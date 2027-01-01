#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HANDOFF_PROMPT_RE =
  /(?:docs\/handoff\/|\bmulti[- ]?wave\b|\bparallel(?:izable)?\b|\bwave\s+\d+|\b>=?\s*3\s+(?:files|modules|tasks)\b)/i;
const SINGLE_MODE_OPT_OUT_RE =
  /\b(?:no\s+swarm|without\s+swarm|tanpa\s+swarm|sequential\s+only|single\s+agent|kerjakan\s+sendiri)\b/i;

const CORE_ARCH_EDIT_RE =
  /(?:^|\/)(?:apps\/api\/drizzle\/.*\.sql$|apps\/api\/src\/db\/(?:schema|rls)\.ts$|apps\/api\/src\/middleware\/auth\.ts$|plugin\/hooks\/[^/]+\.mjs$)/i;

const POLLING_PROMPT_RE =
  /\b(?:wait|check\s+status|poll|monitor|check\s+if\s+done|pantau|cek\s+status)\b/i;

const SWARM_COORDINATION_ASK_RE =
  /\b(?:swarm|parallel|paralel|sequential|berurutan|single[- ]agent|single[- ]session|wave|multi[- ]agent)\b/i;

const POLL_TOOLS = new Set(["read_board", "manage_subagents", "manage_task"]);
const MAX_CONSECUTIVE_POLLS = 2;

const SWARM_SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?|sql|py|go|rs|css|scss|html?|yml|yaml|json)$/i;
const NON_SOURCE_SKIP_RE =
  /(?:^|\/)(?:docs\/|evals\/|CHANGELOG\.md$|README\.md$|\.prettierignore$)/i;

function readStdinJson() {
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function promptDigest(text) {
  return createHash("sha256")
    .update(String(text ?? "").trim())
    .digest("hex")
    .slice(0, 12);
}

export function getDisciplineStatePath(artifactDirectoryPath) {
  const base =
    typeof artifactDirectoryPath === "string" && artifactDirectoryPath.trim()
      ? artifactDirectoryPath.trim()
      : tmpdir();
  return join(base, "scratch", ".discipline-state.json");
}

function emptyState(conversationId = "", promptHash = "") {
  return {
    conversationId,
    promptHash,
    readAdr: false,
    readSwarmSkill: false,
    checkedSwarmModels: false,
    checkedSwarmQuota: false,
    swarmActive: false,
    swarmSuggested: false,
    swarmGateResolved: false,
    editedFiles: [],
    consecutivePolls: 0,
  };
}

export function readDisciplineState(stateFile, conversationId, promptHash) {
  try {
    if (!stateFile || !existsSync(stateFile)) {
      return emptyState(conversationId, promptHash);
    }
    const raw = JSON.parse(readFileSync(stateFile, "utf8"));
    if (!raw || typeof raw !== "object" || raw.conversationId !== conversationId) {
      return emptyState(conversationId, promptHash);
    }
    if (raw.promptHash !== promptHash) {
      // Preserve session-wide reads/swarm flags, reset per-turn counters.
      return {
        ...emptyState(conversationId, promptHash),
        readAdr: Boolean(raw.readAdr),
        readSwarmSkill: Boolean(raw.readSwarmSkill),
        checkedSwarmModels: Boolean(raw.checkedSwarmModels),
        checkedSwarmQuota: Boolean(raw.checkedSwarmQuota),
        swarmActive: Boolean(raw.swarmActive),
      };
    }
    return {
      ...emptyState(conversationId, promptHash),
      ...raw,
      editedFiles: Array.isArray(raw.editedFiles) ? raw.editedFiles : [],
      consecutivePolls: Number(raw.consecutivePolls ?? 0),
    };
  } catch {
    return emptyState(conversationId, promptHash);
  }
}

export function writeDisciplineState(stateFile, state) {
  if (!stateFile) return;
  try {
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state), "utf8");
  } catch {
    // State persistence is best-effort.
  }
}

function hasAdrDir(cwd) {
  if (!cwd) return false;
  try {
    const adrDir = join(cwd, "docs", "adr");
    if (!existsSync(adrDir)) return false;
    return readdirSync(adrDir).some((f) => f.endsWith(".md"));
  } catch {
    return false;
  }
}

function checkHandoffOverviewAudit(cwd, cmdLine) {
  if (!cwd || !/\bgit\s+commit\b/.test(cmdLine)) return null;
  let staged = [];
  try {
    // Only check when staging actually contains docs/handoff files.
    if (!existsSync(join(cwd, "docs", "handoff"))) return null;
    for (const entry of readdirSync(join(cwd, "docs", "handoff"), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      const m = entry.name.match(/^(\d{8})-/);
      if (!m || Number(m[1]) < 20261205) continue;
      const overviewPath = join(cwd, "docs", "handoff", entry.name, "00-overview.md");
      if (!existsSync(overviewPath)) continue;
      const content = readFileSync(overviewPath, "utf8");
      const sectionMatch = content.match(
        /^##\s+Cross-Task Conflict & Semantic Audit\s*\r?\n([\s\S]*?)(?=^##\s+|(?![\s\S]))/m,
      );
      if (!sectionMatch || sectionMatch[1].trim().length === 0) {
        staged.push(`docs/handoff/${entry.name}/00-overview.md`);
      }
    }
  } catch {
    return null;
  }
  if (staged.length > 0 && /handoff/i.test(cmdLine)) {
    return `Blocked by discipline-guard hook: handoff overview missing non-empty \`## Cross-Task Conflict & Semantic Audit\` section (${staged.join(", ")}). Complete the audit before committing handoff files.`;
  }
  return null;
}

export function handlePreInvocation(payload, options = {}) {
  const invocationNum = Number(payload?.invocationNum ?? 0);
  if (invocationNum !== 0) return {};

  const lastUserInput = String(payload?.lastUserInput ?? "");
  const conversationId = String(payload?.conversationId ?? "");
  const pHash = promptDigest(lastUserInput);
  const stateFile =
    options.stateFile ?? getDisciplineStatePath(payload?.artifactDirectoryPath);
  const state = readDisciplineState(stateFile, conversationId, pHash);

  if (
    !state.swarmActive &&
    !SINGLE_MODE_OPT_OUT_RE.test(lastUserInput) &&
    HANDOFF_PROMPT_RE.test(lastUserInput)
  ) {
    state.swarmSuggested = true;
    writeDisciplineState(stateFile, state);
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage:
              "[discipline-guard] This task matches multi-file/parallel or handoff criteria. Proactively read plugin `skills/swarm/SKILL.md`, run `check-swarm-models.mjs` and `check-swarm-quota.mjs`, and coordinate independent work with `/swarm` (skip only for 1-2 tightly coupled files).",
          },
        },
      ],
      terminationBehavior: "",
    };
  }

  writeDisciplineState(stateFile, state);
  return {};
}

export function handlePreToolUse(payload, options = {}) {
  const toolName = String(payload?.toolCall?.name ?? "");
  const args = payload?.toolCall?.args ?? {};
  const cwd = typeof payload?.cwd === "string" ? payload.cwd : "";
  const lastUserInput = String(payload?.lastUserInput ?? "");
  const conversationId = String(payload?.conversationId ?? "");
  const pHash = promptDigest(lastUserInput);
  const stateFile =
    options.stateFile ?? getDisciplineStatePath(payload?.artifactDirectoryPath);
  const state = readDisciplineState(stateFile, conversationId, pHash);

  // Reset consecutive polling counter when doing any non-poll tool call.
  if (!POLL_TOOLS.has(toolName) && state.consecutivePolls > 0) {
    state.consecutivePolls = 0;
  }

  if (toolName === "read_file") {
    const rawPath = String(args?.Path ?? args?.path ?? "").replace(/\\/g, "/");
    if (/(?:^|\/)docs\/adr\/.*\.md$/i.test(rawPath)) {
      state.readAdr = true;
    }
    if (/(?:^|\/)skills\/swarm\/SKILL\.md$/i.test(rawPath)) {
      state.readSwarmSkill = true;
    }
    writeDisciplineState(stateFile, state);
    return { decision: "allow" };
  }

  if (toolName === "run_command") {
    const cmdLine = String(args?.CommandLine ?? args?.commandLine ?? "");
    if (/check-swarm-models\.mjs/.test(cmdLine)) {
      state.checkedSwarmModels = true;
    }
    if (/check-swarm-quota\.mjs|agy\s+usage/.test(cmdLine)) {
      state.checkedSwarmQuota = true;
    }
    writeDisciplineState(stateFile, state);

    const auditDeny = checkHandoffOverviewAudit(cwd, cmdLine);
    if (auditDeny) {
      return { decision: "deny", reason: auditDeny };
    }
    return { decision: "allow" };
  }

  if (toolName === "ask_question") {
    const questions = Array.isArray(args?.questions) ? args.questions : [];
    for (const q of questions) {
      const opts = Array.isArray(q?.options) ? q.options : [];
      if (opts.length > 0 && !/\(Recommended\)/.test(String(opts[0] ?? ""))) {
        writeDisciplineState(stateFile, state);
        return {
          decision: "deny",
          reason:
            'Blocked by discipline-guard hook: every `ask_question` question must place its recommended choice first and tag it literally with `(Recommended)`.',
        };
      }
    }
    const mentionsSwarmCoordination = questions.some((q) => {
      const text = [
        String(q?.question ?? ""),
        ...(Array.isArray(q?.options) ? q.options.map((o) => String(o ?? "")) : []),
      ].join(" ");
      return SWARM_COORDINATION_ASK_RE.test(text);
    });
    if (mentionsSwarmCoordination) {
      state.swarmGateResolved = true;
    }
    writeDisciplineState(stateFile, state);
    return { decision: "allow" };
  }

  if (toolName === "schedule") {
    const isOneShot =
      args?.DurationSeconds !== undefined || args?.durationSeconds !== undefined;
    const isCron = Boolean(args?.CronExpression ?? args?.cronExpression);
    const prompt = String(args?.Prompt ?? args?.prompt ?? "");
    if (isOneShot && !isCron && POLLING_PROMPT_RE.test(prompt)) {
      writeDisciplineState(stateFile, state);
      return {
        decision: "deny",
        reason:
          "Blocked by discipline-guard hook: never use `schedule` as a one-shot polling timer to wait for subagents, workers, or background tasks. End your turn to wake reactively.",
      };
    }
    writeDisciplineState(stateFile, state);
    return { decision: "allow" };
  }

  if (POLL_TOOLS.has(toolName)) {
    state.consecutivePolls += 1;
    writeDisciplineState(stateFile, state);
    if (state.consecutivePolls > MAX_CONSECUTIVE_POLLS) {
      return {
        decision: "deny",
        reason: `Blocked by discipline-guard hook: repeated polling via \`${toolName}\` (${state.consecutivePolls} consecutive calls). End your turn so reactive wakeup resumes you automatically.`,
      };
    }
    return { decision: "allow" };
  }

  if (toolName === "swarm") {
    const action = String(args?.action ?? "");
    if (action === "add") {
      if (!state.readSwarmSkill && !options.skipPreFlightRead) {
        writeDisciplineState(stateFile, state);
        return {
          decision: "deny",
          reason:
            "Blocked by discipline-guard hook: read plugin `skills/swarm/SKILL.md` before spawning swarm workers with `swarm{action:\"add\"}`.",
        };
      }
      if (!state.checkedSwarmModels || !state.checkedSwarmQuota) {
        writeDisciplineState(stateFile, state);
        return {
          decision: "deny",
          reason:
            "Blocked by discipline-guard hook: run both `check-swarm-models.mjs` and `check-swarm-quota.mjs` before calling `swarm{action:\"add\"}`.",
        };
      }
      state.swarmActive = true;
    }
    writeDisciplineState(stateFile, state);
    return { decision: "allow" };
  }

  if (toolName === "edit_file" || toolName === "write_file") {
    const rawPath = String(args?.Path ?? args?.path ?? "").replace(/\\/g, "/");
    if (!rawPath) {
      writeDisciplineState(stateFile, state);
      return { decision: "allow" };
    }

    // 1. Require reading docs/adr/ before modifying core architecture files when docs/adr exists.
    if (
      CORE_ARCH_EDIT_RE.test(rawPath) &&
      hasAdrDir(cwd) &&
      !state.readAdr &&
      !/(?:^|\/)docs\/adr\//i.test(rawPath)
    ) {
      writeDisciplineState(stateFile, state);
      return {
        decision: "deny",
        reason:
          "Blocked by discipline-guard hook: read `docs/adr/` (for example `docs/adr/README.md`) before modifying core architecture files to preserve existing design invariants.",
      };
    }

    // 2. Track unique source files edited in this turn for automatic /swarm threshold nudge (one-time).
    if (
      SWARM_SOURCE_EXT_RE.test(rawPath) &&
      !NON_SOURCE_SKIP_RE.test(rawPath) &&
      !state.editedFiles.includes(rawPath)
    ) {
      state.editedFiles.push(rawPath);
    }

    if (
      state.editedFiles.length >= 3 &&
      !state.swarmActive &&
      !state.swarmGateResolved &&
      !SINGLE_MODE_OPT_OUT_RE.test(lastUserInput)
    ) {
      state.swarmSuggested = true;
      writeDisciplineState(stateFile, state);
      return {
        decision: "deny",
        reason: `Blocked by discipline-guard hook: ${state.editedFiles.length} distinct source files touched in this turn without an active swarm or user decision. Call \`ask_question\` (with \`(Recommended)\` first) asking whether to coordinate with \`/swarm\` or proceed sequentially in single-agent mode, OR read plugin \`skills/swarm/SKILL.md\`, check live models/quota, and spawn a swarm.`,
      };
    }

    writeDisciplineState(stateFile, state);
    return { decision: "allow" };
  }

  writeDisciplineState(stateFile, state);
  return { decision: "allow" };
}

function main() {
  const payload = readStdinJson();
  const eventName = String(payload?.hookEventName ?? "");
  if (eventName === "PreInvocation") {
    console.log(JSON.stringify(handlePreInvocation(payload)));
    return;
  }
  console.log(JSON.stringify(handlePreToolUse(payload)));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  main();
}
