#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evaluateRubricWithJev } from "../scripts/eval-judgment.mjs";
import {
  readJudgmentTuning,
  resolveEffectiveThreshold,
} from "../scripts/jev-shadow-analytics.mjs";
import {
  readSetupConfig,
  resolveTypesafeApiKey,
} from "../scripts/secret-store.mjs";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const CORE_ARCH_PATTERNS = [
  /(?:^|\/)apps\/api\/drizzle\/.*\.sql$/i,
  /(?:^|\/)apps\/api\/src\/db\/(?:schema|rls)\.ts$/i,
  /(?:^|\/)apps\/api\/src\/middleware\/auth\.ts$/i,
  /(?:^|\/)apps\/(?:api|web)\/wrangler\.jsonc$/i,
  /(?:^|\/)packages\/shared\/src\//i,
];

const MANUAL_REVIEW_OPT_OUT_RE =
  /\b(?:manual\s+review|review\s+manual|don'?t\s+merge|do\s+not\s+merge|jangan\s+(?:di-?)?merge|hold\s+(?:the\s+)?merge|tahan\s+merge|tunggu\s+review|leave\s+(?:the\s+)?pr\s+open|biarkan\s+(?:pr\s+)?(?:open|terbuka)|draft\s+(?:pr|only)|buat(?:kan)?\s+draft|hanya\s+(?:buka|buat)\s+pr|only\s+open\s+(?:a\s+|the\s+)?pr|stop\s+after\s+pr|wait\s+for\s+my\s+review)\b/i;

const PR_URL_RE =
  /https:\/\/github\.com\/[^/\s"'`)]+\/[^/\s"'`)]+\/pull\/(\d+)\b/g;

const MERGED_OUTPUT_RE =
  /\b(?:Squashed and merged|Merged pull request|Rebased and merged|already merged)\b/i;

const PROD_RELEASE_INTENT_RE =
  /\b(?:rilis(?:\s+ke)?\s+prod(?:uction)?|release\s+to\s+prod(?:uction)?|promote\s+(?:staging\s+)?to\s+main|deploy\s+(?:ke\s+|to\s+)?prod(?:uction)?)\b/i;

const RELEASE_BOT_LINE_RE =
  /(?:release-please--|\bchore\(main\):\s*release\b|chore\/sync-main-to-staging|\bsync\s+main\s+into\s+staging\b)/i;

const BOT_CONFLICT_OR_FAILURE_RE =
  /"mergeStateStatus"\s*:\s*"(?:DIRTY|CONFLICTING|BLOCKED)"|"mergeable"\s*:\s*"CONFLICTING"|"conclusion"\s*:\s*"(?:FAILURE|TIMED_OUT|CANCELLED|ACTION_REQUIRED)"/i;

const POLICY_MD_RE =
  /(?:^|\/)plugin\/(?:rules\/[^/]+\.md|skills\/[^/]+\/SKILL\.md)$/i;
const POLICY_ENFORCER_RE =
  /(?:^|\/)(?:plugin\/(?:hooks|scripts|tests)\/|plugin\/policy\/judgment-rubrics\.json$|scripts\/|tests\/|\.github\/workflows\/|\.githooks\/)/i;
const POLICY_REGISTRY_RE = /(?:^|\/)plugin\/policy\/rules-registry\.json$/i;
const IMPERATIVE_CLAUSE_RE =
  /\b(?:MUST|NEVER|wajib|dilarang|forbidden|selalu)\b/i;

const ZERO_ERROR_CLAIM_RE =
  /\b(?:zero\s+errors?|0\s+errors?|0\s+issues?|0\s+warnings?|all\s+(?:tests?|checks?)\s+pass(?:ed|ing)?|semua\s+(?:test|tes|cek)\s+(?:lulus|hijau|pass)|tanpa\s+error)\b/i;
const VERIFY_CMD_RE =
  /\b(?:npm\s+run\s+(?:test|lint|eval|build|check|typecheck)|node\s+--test|node\s+evals\/|node\s+scripts\/lint-|bun\s+(?:run\s+)?(?:test|lint|build|check)|pnpm\s+(?:run\s+)?(?:test|lint|build|check)|pytest|cargo\s+test|go\s+test)\b/i;
const UI_CAPTURE_REQUEST_RE =
  /\b(?:ui:capture|screenshot(?:s)?|capture\s+ui|tangkap\s+layar|verifikasi\s+visual|visual\s+verif\w*|video\s+singkat|screen\s*record\w*|rekam(?:an)?\s+layar)\b/i;
const UI_CAPTURE_CMD_RE = /\b(?:ui:capture|capture-ui\.mjs)\b/i;
const STOP_HOOK_BLOCK_RE = /Stop hook blocked termination/i;

const DANGLING_CONFIRM_RE =
  /(?:(?:silakan|mohon|tolong)\s+(?:konfirmasi|pilih|tentukan)[^.\n]{0,100}(?:di\s+bawah|berikut|sebelum|popup|dialog|modal|tombol)|pilih\s+(?:tindak\s+lanjut|langkah|preferensi|opsi|pilihan|cakupan)[^.\n]{0,80}(?:di\s+bawah|berikut|sebelum|popup|dialog|modal)|pada\s+(?:popup|dialog|kartu)\s+(?:konfirmasi|pilihan|pertanyaan)|konfirmasi\s+(?:pilihan|preferensi|cakupan|opsi)[^.\n]{0,60}(?:di\s+bawah|berikut|popup|sebelum)|\b(?:please\s+)?(?:confirm|choose|select|pick)\s+(?:(?:your|the|preferred|desired|next|final)\s+){0,3}(?:options?|choices?|preferences?|scope|next\s+step|steps?)[^.\n]{0,60}\b(?:below|popup|dialog|modal|before\s+(?:i|we)\s+(?:proceed|start|spawn|create|run))\b)/i;
const COLON_CONFIRM_RE =
  /(?:konfirmasi|pilih|select|choose|confirm)[^.\n]{0,90}:\s*$/i;
const SWARM_PREFLIGHT_WAIT_RE =
  /\b(?:konfirmasi|pilih|swarm|worker|preflight|pre-flight|confirm|choose|select)\b/i;

const TASK_ID_RE = /task id:\s*([^\s]+)/i;
const SYSTEM_SENDER_RE = /\bsender=([^\s]+)/;
const SYSTEM_EXIT_CODE_RE = /Command exited with code (\d+)/;

function readStdinJson() {
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getCurrentBranch(cwd) {
  if (!cwd) return "";
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function getChangedFiles(cwd) {
  if (!cwd) return [];
  try {
    const stdout = execFileSync(
      "git",
      ["status", "--porcelain", "--untracked-files=all"],
      {
        cwd,
        encoding: "utf8",
        timeout: 3000,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    const files = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
      if (!rawLine || rawLine.length < 4) continue;
      let filePath = rawLine.slice(3).trim();
      const renameIdx = filePath.indexOf(" -> ");
      if (renameIdx !== -1) {
        filePath = filePath.slice(renameIdx + 4).trim();
      }
      if (filePath.startsWith('"') && filePath.endsWith('"')) {
        filePath = filePath.slice(1, -1);
      }
      if (filePath) files.push(filePath.replace(/\\/g, "/"));
    }
    return files;
  } catch {
    return [];
  }
}

function extractTextFromEntry(entry) {
  if (!entry || typeof entry !== "object") return "";
  const role = String(
    entry.role ?? entry.author ?? entry.type ?? "",
  ).toLowerCase();
  const isModel =
    role === "assistant" ||
    role === "model" ||
    role === "planner_response" ||
    entry.isAssistant === true ||
    typeof entry.modelResponse === "string";

  if (!isModel && role && role !== "message") return "";

  for (const key of ["modelResponse", "response", "text", "content"]) {
    const val = entry[key];
    if (typeof val === "string" && val.trim()) return val;
    if (Array.isArray(val)) {
      const joined = val
        .map((part) =>
          typeof part === "string" ? part : (part?.text ?? part?.content ?? ""),
        )
        .filter(Boolean)
        .join("\n");
      if (joined.trim()) return joined;
    }
  }
  if (entry.message && typeof entry.message === "object") {
    return extractTextFromEntry(entry.message);
  }
  return "";
}

export function readTranscriptEntries(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  try {
    const lines = readFileSync(transcriptPath, "utf8").trim().split(/\r?\n/);
    const entries = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        // Ignore malformed JSONL line.
      }
    }
    return entries;
  } catch {
    return [];
  }
}

function findLastAssistantText(entries) {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const text = extractTextFromEntry(entries[i]);
    if (text) return text;
  }
  return "";
}

export function readLastAssistantText(transcriptPath) {
  return findLastAssistantText(readTranscriptEntries(transcriptPath));
}

function unwrapTranscriptArg(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      return typeof parsed === "string" ? parsed : trimmed;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function stripHeredocs(commandLine) {
  return String(commandLine ?? "").replace(
    /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[\s\S]*?\r?\n\2(?=\s|$)/g,
    "",
  );
}

function stripLeadingEnvAssignments(segment) {
  let rest = String(segment ?? "").trim();
  while (rest) {
    const match = rest.match(
      /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s;|&]+)\s+/,
    );
    if (!match) break;
    rest = rest.slice(match[0].length);
  }
  return rest;
}

function parseGhPrSegments(commandLine) {
  const cleaned = stripHeredocs(commandLine);
  const segments = cleaned.split(/\s*(?:&&|\|\||;|\r?\n|\|)\s*/);
  const commands = [];

  for (const rawSeg of segments) {
    const seg = stripLeadingEnvAssignments(rawSeg);
    const match = seg.match(/^gh\s+pr\s+(create|merge|close|checks|list|view)\b(.*)$/);
    if (!match) continue;
    commands.push({ action: match[1], argsText: match[2] ?? "" });
  }
  return commands;
}

function extractPrNumberFromArgs(argsText, fallbackPr) {
  const urlMatch = argsText.match(/\/pull\/(\d+)\b/);
  if (urlMatch) return urlMatch[1];

  const tokens = argsText.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (/^(?:-R|--repo|-F|--body-file|-t|--subject|-b|--body|-A|--author-email|--match-head-commit)$/.test(tok)) {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) continue;
    const clean = tok.replace(/^["'#]+|["']+$/g, "");
    if (/^\d+$/.test(clean)) return clean;
  }
  return fallbackPr ?? "";
}

function isStagingPrCreate(argsText) {
  if (/(?:^|\s)--draft(?=\s|$)/.test(argsText)) return false;
  return /(?:^|\s)(?:--base(?:=|\s+)|-B\s+)["']?staging["']?(?=\s|$)/.test(
    argsText,
  );
}

function extractLastPrNumberFromOutput(text) {
  let last = "";
  for (const match of String(text ?? "").matchAll(PR_URL_RE)) {
    last = match[1];
  }
  return last;
}

function findCurrentTurnStart(entries) {
  let turnStart = 0;
  let userText = "";
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    const role = String(entry?.role ?? "").toLowerCase();
    if (type === "USER_INPUT" || role === "user") {
      userText = String(entry?.content ?? "");
      turnStart = i + 1;
      break;
    }
  }
  return { turnStart, userText };
}

function scanTurnGhPrEvents(
  entries,
  turnStart,
  { onCreate, onListOrView, getFallbackPr, onMerged } = {},
) {
  const mergedPrs = new Set();
  const closedPrs = new Set();
  const failedPrs = new Set();
  const bgTaskPrMap = new Map();
  let pendingToolCalls = [];

  for (let i = turnStart; i < entries.length; i += 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();

    if (type === "PLANNER_RESPONSE" && Array.isArray(entry?.tool_calls)) {
      pendingToolCalls = [...entry.tool_calls];
      continue;
    }

    if (type === "SYSTEM_MESSAGE") {
      const content = String(entry?.content ?? "");
      const sender = content.match(SYSTEM_SENDER_RE)?.[1];
      const exitMatch = content.match(SYSTEM_EXIT_CODE_RE);
      if (sender && bgTaskPrMap.has(sender)) {
        const { action, pr } = bgTaskPrMap.get(sender);
        if (exitMatch && exitMatch[1] !== "0") {
          failedPrs.add(pr);
        } else if (
          action === "merge" &&
          ((exitMatch && exitMatch[1] === "0") || MERGED_OUTPUT_RE.test(content))
        ) {
          mergedPrs.add(pr);
          onMerged?.(pr);
        }
      }
      continue;
    }

    if (type === "GENERIC" && pendingToolCalls.length > 0) {
      const toolCall = pendingToolCalls.shift();
      if (toolCall?.name !== "run_command") continue;

      const cmdLine = unwrapTranscriptArg(
        toolCall?.args?.CommandLine ?? toolCall?.args?.commandLine,
      );
      const prCommands = parseGhPrSegments(cmdLine);
      if (prCommands.length === 0) continue;

      const content = String(entry?.content ?? "");
      const status = String(entry?.status ?? "").toUpperCase();
      const exitCode =
        entry?.exit_code !== undefined ? Number(entry.exit_code) : undefined;

      for (const cmd of prCommands) {
        if (cmd.action === "create") {
          if (exitCode === 0) {
            onCreate?.(cmd.argsText, content);
          }
          continue;
        }

        if (cmd.action === "list" || cmd.action === "view") {
          onListOrView?.(content);
          continue;
        }

        const prNum = extractPrNumberFromArgs(
          cmd.argsText,
          getFallbackPr ? getFallbackPr() : "",
        );
        if (!prNum) continue;

        if (status === "RUNNING") {
          const taskId = content.match(TASK_ID_RE)?.[1];
          if (taskId && (cmd.action === "checks" || cmd.action === "merge")) {
            bgTaskPrMap.set(taskId, { action: cmd.action, pr: prNum });
          }
          continue;
        }

        if (cmd.action === "merge") {
          if (exitCode === 0 || MERGED_OUTPUT_RE.test(content)) {
            mergedPrs.add(prNum);
            onMerged?.(prNum);
          } else if (
            status === "ERROR" ||
            (exitCode !== undefined && exitCode !== 0)
          ) {
            failedPrs.add(prNum);
          }
        } else if (cmd.action === "close") {
          if (exitCode === 0) closedPrs.add(prNum);
        } else if (cmd.action === "checks") {
          if (
            status === "ERROR" ||
            (exitCode !== undefined && exitCode !== 0)
          ) {
            failedPrs.add(prNum);
          }
        }
      }
    }
  }

  return { mergedPrs, closedPrs, failedPrs };
}

export function analyzeStagingPrTurn(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { unmergedStagingPrs: [], mergedStagingCount: 0 };
  }

  const { turnStart } = findCurrentTurnStart(entries);
  const openedStagingPrs = new Set();

  const { mergedPrs, closedPrs, failedPrs } = scanTurnGhPrEvents(
    entries,
    turnStart,
    {
      onCreate: (argsText, content) => {
        if (isStagingPrCreate(argsText)) {
          const prNum = extractLastPrNumberFromOutput(content);
          if (prNum) openedStagingPrs.add(prNum);
        }
      },
      getFallbackPr: () =>
        openedStagingPrs.size === 1 ? [...openedStagingPrs][0] : "",
    },
  );

  const unmergedStagingPrs = [...openedStagingPrs].filter(
    (pr) => !mergedPrs.has(pr) && !closedPrs.has(pr) && !failedPrs.has(pr),
  );
  const mergedStagingCount = [...openedStagingPrs].filter((pr) =>
    mergedPrs.has(pr),
  ).length;

  return { unmergedStagingPrs, mergedStagingCount };
}

function isMainPromotionPrCreate(argsText) {
  if (/(?:^|\s)--draft(?=\s|$)/.test(argsText)) return false;
  const targetsMain =
    /(?:^|\s)(?:--base(?:=|\s+)|-B\s+)["']?main["']?(?=\s|$)/.test(argsText);
  const fromStaging =
    /(?:^|\s)(?:--head(?:=|\s+)|-H\s+)["']?staging["']?(?=\s|$)/.test(argsText);
  return targetsMain && fromStaging;
}

function extractOpenBotPrsFromOutput(content) {
  const found = new Map();
  const text = String(content ?? "");
  if (!RELEASE_BOT_LINE_RE.test(text)) return found;

  const trimmed = text.trim();
  const jsonStart = trimmed.search(/[[{]/);
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart));
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const num = String(item.number ?? "").trim();
        if (!/^\d+$/.test(num)) continue;
        const state = String(item.state ?? "OPEN").toUpperCase();
        if (state && state !== "OPEN") continue;
        const head = String(item.headRefName ?? "");
        const title = String(item.title ?? "");
        if (!RELEASE_BOT_LINE_RE.test(`${head} ${title}`)) continue;
        const rawItem = JSON.stringify(item);
        const kind = /sync-main-to-staging|sync\s+main\s+into\s+staging/i.test(
          `${head} ${title}`,
        )
          ? "sync-main-to-staging"
          : "release-please";
        found.set(num, {
          kind,
          hasFailureOrConflict: BOT_CONFLICT_OR_FAILURE_RE.test(rawItem),
        });
      }
      if (found.size > 0) return found;
    } catch {
      // Fall through to plain-text line parsing for `gh pr list` table output.
    }
  }

  for (const line of text.split(/\r?\n/)) {
    if (!RELEASE_BOT_LINE_RE.test(line)) continue;
    const match = line.match(/^\s*#?(\d+)\s+/);
    if (!match) continue;
    const num = match[1];
    const kind = /sync-main-to-staging|sync\s+main\s+into\s+staging/i.test(line)
      ? "sync-main-to-staging"
      : "release-please";
    found.set(num, {
      kind,
      hasFailureOrConflict: BOT_CONFLICT_OR_FAILURE_RE.test(text),
    });
  }
  return found;
}

export function analyzeProdReleaseTurn(entries, lastUserInput = "") {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { promotedMain: false, unmergedBotPrs: [] };
  }

  const { turnStart, userText: detectedUserText } = findCurrentTurnStart(entries);
  const userText = String(lastUserInput ?? "") || detectedUserText;
  let promotedMain = PROD_RELEASE_INTENT_RE.test(userText);
  const mainPrs = new Set();
  const openBotPrs = new Map();

  const { mergedPrs, closedPrs, failedPrs } = scanTurnGhPrEvents(
    entries,
    turnStart,
    {
      onCreate: (argsText, content) => {
        if (isMainPromotionPrCreate(argsText)) {
          const prNum = extractLastPrNumberFromOutput(content);
          if (prNum) mainPrs.add(prNum);
        }
      },
      onListOrView: (content) => {
        for (const [prNum, meta] of extractOpenBotPrsFromOutput(content)) {
          const prev = openBotPrs.get(prNum);
          openBotPrs.set(prNum, {
            kind: meta.kind,
            hasFailureOrConflict:
              Boolean(prev?.hasFailureOrConflict) || meta.hasFailureOrConflict,
          });
        }
      },
      onMerged: (prNum) => {
        if (mainPrs.has(prNum)) promotedMain = true;
      },
    },
  );

  if (!promotedMain) {
    return { promotedMain: false, unmergedBotPrs: [] };
  }

  const unmergedBotPrs = [...openBotPrs.entries()]
    .filter(
      ([pr, meta]) =>
        !meta.hasFailureOrConflict &&
        !mergedPrs.has(pr) &&
        !closedPrs.has(pr) &&
        !failedPrs.has(pr),
    )
    .map(([pr, meta]) => ({ pr, kind: meta.kind }));

  return { promotedMain, unmergedBotPrs };
}

export function getAddedRuleLines(cwd, changedFiles) {
  if (!cwd) return [];
  const policyMdFiles = changedFiles.filter((f) => POLICY_MD_RE.test(f));
  if (policyMdFiles.length === 0) return [];
  const added = [];
  for (const file of policyMdFiles) {
    try {
      const diff = execFileSync("git", ["diff", "-U0", "HEAD", "--", file], {
        cwd,
        encoding: "utf8",
        timeout: 3000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      for (const line of diff.split(/\r?\n/)) {
        if (!line.startsWith("+") || line.startsWith("+++")) continue;
        const text = line.slice(1).trim();
        if (text && IMPERATIVE_CLAUSE_RE.test(text)) {
          added.push(`${file}: ${text.slice(0, 120)}`);
        }
      }
    } catch {
      // File may be untracked or repo may have no HEAD.
    }
  }
  return added;
}

export function getVerificationStatusInTurn(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      ran: false,
      allLatestPassed: false,
      failingCmds: [],
      ranUiCapture: false,
    };
  }
  let turnStart = 0;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    const role = String(entry?.role ?? "").toLowerCase();
    if (type === "USER_INPUT" || role === "user") {
      turnStart = i + 1;
      break;
    }
  }
  let pendingToolCalls = [];
  const latestByCmd = new Map();
  let ranUiCapture = false;
  for (let i = turnStart; i < entries.length; i += 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    if (type === "PLANNER_RESPONSE" && Array.isArray(entry?.tool_calls)) {
      pendingToolCalls = [...entry.tool_calls];
      continue;
    }
    if (type === "GENERIC" && pendingToolCalls.length > 0) {
      const toolCall = pendingToolCalls.shift();
      if (toolCall?.name !== "run_command") continue;
      const cmdLine = unwrapTranscriptArg(
        toolCall?.args?.CommandLine ?? toolCall?.args?.commandLine,
      );
      const exitCode =
        entry?.exit_code !== undefined ? Number(entry.exit_code) : undefined;
      if (UI_CAPTURE_CMD_RE.test(cmdLine) && exitCode === 0) {
        ranUiCapture = true;
      }
      if (VERIFY_CMD_RE.test(cmdLine) && exitCode !== undefined) {
        latestByCmd.set(cmdLine.trim(), exitCode);
      }
    }
  }
  if (latestByCmd.size === 0) {
    return {
      ran: false,
      allLatestPassed: false,
      failingCmds: [],
      ranUiCapture,
    };
  }
  const failingCmds = [...latestByCmd.entries()]
    .filter(([, code]) => code !== 0)
    .map(([cmd]) => cmd);
  return {
    ran: true,
    allLatestPassed: failingCmds.length === 0,
    failingCmds,
    ranUiCapture,
  };
}

export function hasPassingVerificationInTurn(entries) {
  return getVerificationStatusInTurn(entries).allLatestPassed;
}

export function hasAnsweredAskQuestionAfterStopBlock(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  const { turnStart } = findCurrentTurnStart(entries);
  let lastStopBlockIndex = -1;
  for (let i = turnStart; i < entries.length; i += 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    if (type !== "SYSTEM_MESSAGE") continue;
    const msgText = String(
      entry?.content ?? entry?.text ?? entry?.systemMessage ?? "",
    );
    if (STOP_HOOK_BLOCK_RE.test(msgText)) {
      lastStopBlockIndex = i;
    }
  }
  if (lastStopBlockIndex === -1) return false;

  for (let i = lastStopBlockIndex + 1; i < entries.length; i += 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    if (type !== "PLANNER_RESPONSE" || !Array.isArray(entry?.tool_calls)) {
      continue;
    }
    if (entry.tool_calls.some((tc) => String(tc?.name ?? "") === "ask_question")) {
      return true;
    }
  }
  return false;
}

export function analyzeMissingAskQuestion(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { missing: false, kind: null };
  }

  let turnStart = 0;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    const role = String(entry?.role ?? "").toLowerCase();
    if (type === "USER_INPUT" || role === "user") {
      turnStart = i + 1;
      break;
    }
  }

  let sawQuotaCheck = false;
  let sawSwarmAdd = false;
  let sawAskQuestionAfterQuota = false;
  let lastAssistant = null;

  for (let i = turnStart; i < entries.length; i += 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    const role = String(entry?.role ?? "").toLowerCase();
    const isAssistant =
      type === "PLANNER_RESPONSE" || role === "assistant" || role === "model";
    if (!isAssistant) continue;

    lastAssistant = entry;
    const toolCalls = Array.isArray(entry?.tool_calls) ? entry.tool_calls : [];
    for (const tc of toolCalls) {
      const name = String(tc?.name ?? "");
      if (name === "ask_question") {
        if (sawQuotaCheck) {
          sawAskQuestionAfterQuota = true;
        }
      } else if (name === "run_command") {
        const cmdLine = unwrapTranscriptArg(
          tc?.args?.CommandLine ?? tc?.args?.commandLine ?? "",
        );
        if (/check-swarm-quota\.mjs/.test(cmdLine)) {
          sawQuotaCheck = true;
          sawAskQuestionAfterQuota = false;
        }
      } else if (name === "swarm") {
        const action = unwrapTranscriptArg(tc?.args?.action ?? "");
        if (action === "add") {
          sawSwarmAdd = true;
        }
      }
    }
  }

  if (!lastAssistant) {
    return { missing: false, kind: null };
  }

  const lastToolCalls = Array.isArray(lastAssistant?.tool_calls)
    ? lastAssistant.tool_calls
    : [];
  if (lastToolCalls.some((tc) => String(tc?.name ?? "") === "ask_question")) {
    return { missing: false, kind: null };
  }

  const text = extractTextFromEntry(lastAssistant).trim();
  if (!text) {
    return { missing: false, kind: null };
  }

  const tail = text.slice(-320);
  if (DANGLING_CONFIRM_RE.test(tail)) {
    return { missing: true, kind: "dangling-prose" };
  }
  if (COLON_CONFIRM_RE.test(tail)) {
    return { missing: true, kind: "dangling-colon" };
  }
  if (
    sawQuotaCheck &&
    !sawSwarmAdd &&
    !sawAskQuestionAfterQuota &&
    SWARM_PREFLIGHT_WAIT_RE.test(tail)
  ) {
    return { missing: true, kind: "swarm-preflight" };
  }

  return { missing: false, kind: null };
}

function hasUiCaptureScript(cwd) {
  if (!cwd) return false;
  try {
    const pkgPath = `${cwd.replace(/[\\/]+$/, "")}/package.json`;
    if (!existsSync(pkgPath)) return false;
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    return typeof pkg?.scripts?.["ui:capture"] === "string";
  } catch {
    return false;
  }
}

function hasBrowserSubagentInTurn(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  const { turnStart } = findCurrentTurnStart(entries);
  for (let i = turnStart; i < entries.length; i += 1) {
    const entry = entries[i];
    const type = String(entry?.type ?? "").toUpperCase();
    if (type !== "PLANNER_RESPONSE" || !Array.isArray(entry?.tool_calls)) {
      continue;
    }
    for (const tc of entry.tool_calls) {
      if (String(tc?.name ?? "") !== "invoke_subagent") continue;
      const typeName = unwrapTranscriptArg(
        tc?.args?.TypeName ?? tc?.args?.typeName ?? "",
      );
      if (typeName.toLowerCase() === "browser") {
        return true;
      }
    }
  }
  return false;
}

const MANUAL_UAT_HOMEWORK_RE =
  /\b(?:user acceptance checklist|daftar uji manual|silakan\s+(?:anda\s+)?(?:uji|coba|cek)\s+(?:sendiri|manual))\b/i;

const UI_VERIFY_BLOCKER_RE =
  /\b(?:unable to verify|could not verify|cannot verify|blocked|tidak dapat diverifikasi|belum dapat diverifikasi|server unavailable|environment unavailable)\b/i;

const USER_ASKED_CHECKLIST_RE =
  /\b(?:checklist|uat|manual\s+steps?|langkah\s+uji)\b/i;

export function evaluateStop(
  input,
  {
    changedFiles = [],
    lastAssistantText = "",
    currentBranch = "",
    transcriptEntries = [],
    addedRuleLines = [],
  } = {},
) {
  if (input?.terminationReason && input.terminationReason !== "NO_TOOL_CALL") {
    return {};
  }
  if (input?.continuationActive === true) {
    // Harness keeps continuationActive=true after answered ask_question tool calls
    // within the same turn. Re-run Check 7 only when a new ask_question phase occurred
    // after the previous stop-hook block so anti-loop behavior remains intact.
    if (hasAnsweredAskQuestionAfterStopBlock(transcriptEntries)) {
      const askStatus = analyzeMissingAskQuestion(transcriptEntries);
      if (askStatus.missing) {
        return {
          decision: "continue",
          reason: `Missing \`ask_question\` tool call (${askStatus.kind}): your final message asks the user to confirm choices, but no \`ask_question\` tool call was emitted. Call \`ask_question\` now with empty or one-line prose (do not repeat the long summary) and place literal \`(Recommended)\` on the first option of every question.`,
        };
      }
    }
    return {};
  }

  const normalizedFiles = Array.isArray(changedFiles)
    ? changedFiles.map((f) => String(f).replace(/\\/g, "/"))
    : [];
  const reasons = [];

  const verifyStatus = getVerificationStatusInTurn(transcriptEntries);
  const ranBrowserSubagent = hasBrowserSubagentInTurn(transcriptEntries);
  const uiFiles = normalizedFiles.filter(
    (f) =>
      /(?:^|\/)apps\/web\/src\//i.test(f) &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(f),
  );
  if (uiFiles.length > 0) {
    const agentVerifiedUi =
      (verifyStatus.ran && verifyStatus.allLatestPassed) ||
      verifyStatus.ranUiCapture ||
      ranBrowserSubagent;
    const userAskedChecklist = USER_ASKED_CHECKLIST_RE.test(
      String(input?.lastUserInput ?? ""),
    );
    const assignedManualHomework =
      !userAskedChecklist && MANUAL_UAT_HOMEWORK_RE.test(lastAssistantText);
    const statedHonestBlocker = UI_VERIFY_BLOCKER_RE.test(lastAssistantText);

    if (assignedManualHomework) {
      reasons.push(
        "UI files were modified (apps/web/src/). Do NOT assign a manual User Acceptance Checklist or manual testing steps to the user. Run the verification yourself (tests/build/lint/ui:capture with exit_code: 0 or invoke_subagent(TypeName=\"browser\")) and report what you verified (or an honest blocker).",
      );
    } else if (!agentVerifiedUi && !statedHonestBlocker) {
      reasons.push(
        "UI files were modified (apps/web/src/) without agent-owned verification evidence in this turn. Do NOT push a manual User Acceptance Checklist onto the user: verify the screen yourself first (run tests/build/lint/ui:capture with exit_code: 0 or invoke_subagent(TypeName=\"browser\")), then report the verified summary (or state an honest environment blocker).",
      );
    }
  }

  const archFiles = normalizedFiles.filter(
    (f) =>
      CORE_ARCH_PATTERNS.some((re) => re.test(f)) &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(f),
  );
  const hasAdrChange = normalizedFiles.some((f) =>
    /(?:^|\/)docs\/adr\/.+\.md$/i.test(f),
  );
  const mentionsAdr = /\bADR(?:\s*#?\d+)?\b|docs\/adr\//i.test(
    lastAssistantText,
  );
  if (archFiles.length > 0 && !hasAdrChange && !mentionsAdr) {
    reasons.push(
      `Core architecture files were modified (${archFiles.slice(0, 4).join(", ")}), with no ADR update under docs/adr/. Automatically evaluate ADR impact without waiting for the user: if this introduces a cross-cutting or hard-to-reverse decision, record a new ADR in docs/adr/NNNN-<slug>.md now; otherwise briefly state which existing ADR invariant it preserves.`,
    );
  }

  const allowStagingPrPause =
    input?.fullyIdle === false ||
    MANUAL_REVIEW_OPT_OUT_RE.test(String(input?.lastUserInput ?? ""));

  if (!allowStagingPrPause) {
    const { unmergedStagingPrs, mergedStagingCount } =
      analyzeStagingPrTurn(transcriptEntries);
    if (unmergedStagingPrs.length > 0) {
      const prList = unmergedStagingPrs.map((pr) => `#${pr}`).join(", ");
      reasons.push(
        `Staging PR ${prList} was opened in this turn and is still unmerged with no CI watch running in the background. Do not stop to ask the user: watch CI (\`gh pr checks <pr> --watch --fail-fast\` as a single command, letting automatic wakeup resume you), merge with \`gh pr merge <pr> --squash --delete-branch\` once all required checks pass, finish post-merge cleanup, and verify linked issues are closed. Stop only if CI fails, merge conflicts require human judgment, or the user explicitly asked for manual review.`,
      );
    } else if (
      mergedStagingCount > 0 &&
      currentBranch &&
      currentBranch !== "staging" &&
      currentBranch !== "main" &&
      currentBranch !== "HEAD"
    ) {
      reasons.push(
        `A staging PR was merged in this turn, but the local repository is still on feature branch \`${currentBranch}\`. Complete mandatory post-merge cleanup before finishing: remove any associated worktree, switch to \`staging\`, run \`git fetch --prune\`, fast-forward local \`staging\`, and delete \`${currentBranch}\`.`,
      );
    }

    const { unmergedBotPrs } = analyzeProdReleaseTurn(
      transcriptEntries,
      input?.lastUserInput,
    );
    if (unmergedBotPrs.length > 0) {
      const botList = unmergedBotPrs
        .map((item) => `#${item.pr} (${item.kind})`)
        .join(", ");
      reasons.push(
        `Production release is incomplete: bot PR ${botList} is still open with no reported CI failure or merge conflict. Do not stop to ask the user: if \`mergeStateStatus\` is transiently \`UNKNOWN\`, re-check until GitHub computes mergeability; watch CI if pending; merge green conflict-free \`release-please--*\` / \`chore/sync-main-to-staging\` PRs; and verify the published release tag and \`staging\` sync. Stop only if CI fails, merge conflicts occur (\`DIRTY\`/\`CONFLICTING\`), or the user explicitly opted out for manual review.`,
      );
    }
  }

  // Check 4: Anti-MD-Only guard for plugin policy files
  const policyMdChanged = normalizedFiles.some((f) => POLICY_MD_RE.test(f));
  const hasRegistryChange = normalizedFiles.some((f) =>
    POLICY_REGISTRY_RE.test(f),
  );
  const hasEnforcerChange = normalizedFiles.some((f) =>
    POLICY_ENFORCER_RE.test(f),
  );
  if (
    policyMdChanged &&
    Array.isArray(addedRuleLines) &&
    addedRuleLines.length > 0 &&
    !(hasRegistryChange && hasEnforcerChange)
  ) {
    reasons.push(
      `Anti-MD-Only guard: imperative policy prose was added in plugin rules/skills (${addedRuleLines.length} line(s)) without updating both \`plugin/policy/rules-registry.json\` and an executable enforcer (hook, script, test, CI workflow, or \`plugin/policy/judgment-rubrics.json\`). Register the rule and back it with deterministic verification (or an explicit tracked gap) before finishing.`,
    );
  }

  // Check 5: Anti-Fake-Green claim check (ALL latest verification commands must exit 0)
  if (
    normalizedFiles.length > 0 &&
    ZERO_ERROR_CLAIM_RE.test(String(lastAssistantText ?? "")) &&
    (!verifyStatus.ran || !verifyStatus.allLatestPassed)
  ) {
    const detail =
      verifyStatus.failingCmds.length > 0
        ? ` Failing latest command(s): ${verifyStatus.failingCmds.join(", ")}.`
        : "";
    reasons.push(
      `Anti-Fake-Green guard: final message claims tests passed or zero errors/issues/warnings while files were modified, but not all latest verification commands passed (\`exit_code: 0\`).${detail} Run the actual test/lint/eval command and report observed output (or state UNKNOWN honestly).`,
    );
  }

  // Check 6: Conditional visual verification / capture (screenshot or short video) when requested
  if (
    UI_CAPTURE_REQUEST_RE.test(String(input?.lastUserInput ?? "")) &&
    hasUiCaptureScript(input?.cwd) &&
    !verifyStatus.ranUiCapture
  ) {
    reasons.push(
      "Visual verification or capture (screenshot or short video) was requested and `package.json` defines `ui:capture`, but `ui:capture` did not complete with `exit_code: 0` in this turn. Run `ui:capture` and inspect the captures before finishing.",
    );
  }

  // Check 7: Prevent dangling confirmation prose without an ask_question tool call
  const askStatus = analyzeMissingAskQuestion(transcriptEntries);
  if (askStatus.missing) {
    reasons.push(
      `Missing \`ask_question\` tool call (${askStatus.kind}): your final message asks the user to confirm choices, but no \`ask_question\` tool call was emitted. Call \`ask_question\` now with empty or one-line prose (do not repeat the long summary) and place literal \`(Recommended)\` on the first option of every question.`,
    );
  }

  if (reasons.length > 0) {
    return {
      decision: "continue",
      reason: reasons.join("\n\n"),
    };
  }

  return {};
}

export async function runJevStopShadow({
  dataDir = "",
  env = process.env,
  changedFiles = [],
  lastAssistantText = "",
  fetchImpl,
  timeoutMs = 2500,
  budgetMs = 3500,
} = {}) {
  const cleanDir = typeof dataDir === "string" ? dataDir.trim() : "";
  if (!cleanDir || !Array.isArray(changedFiles) || changedFiles.length === 0) {
    return null;
  }

  const rubricsPath = join(PLUGIN_ROOT, "policy", "judgment-rubrics.json");
  if (!existsSync(rubricsPath)) {
    return null;
  }

  let rubricsCfg;
  try {
    rubricsCfg = JSON.parse(readFileSync(rubricsPath, "utf8"));
  } catch {
    return null;
  }
  const rubrics = Array.isArray(rubricsCfg?.rubrics) ? rubricsCfg.rubrics : [];
  if (rubrics.length === 0) return null;

  const setupCfg = readSetupConfig(cleanDir);
  const tuning = readJudgmentTuning(cleanDir);
  const keyInfo = resolveTypesafeApiKey({ dataDir: cleanDir, env });
  const credentialMode =
    keyInfo.source === "env" || keyInfo.source === "plugin_data"
      ? keyInfo.source
      : "unset";

  const statePayload = JSON.stringify({
    changedFiles: changedFiles.slice(0, 40),
    assistantReplyExcerpt: String(lastAssistantText ?? "").slice(0, 2000),
  });

  const ts = new Date().toISOString();
  const perCallTimeoutMs = Math.max(1, Math.min(timeoutMs, budgetMs));
  let budgetTimer;
  const budgetExpired = new Promise((resolveExpired) => {
    budgetTimer = setTimeout(() => resolveExpired("budget_exceeded"), budgetMs);
  });

  let verdicts;
  try {
    verdicts = await Promise.all(
      rubrics.map(async (rubric) => {
        const effectiveThreshold = resolveEffectiveThreshold(rubric, tuning);
        const tunedRubric =
          effectiveThreshold === rubric.threshold
            ? rubric
            : { ...rubric, threshold: effectiveThreshold };
        if (!keyInfo.apiKey) {
          return {
            status: "UNKNOWN",
            probability: null,
            model: null,
            latencyMs: 0,
            reason: "Missing TYPESAFE_API_KEY in plugin storage or environment.",
          };
        }
        const call = evaluateRubricWithJev({
          rubric: tunedRubric,
          state: statePayload,
          apiKey: keyInfo.apiKey,
          endpoint: rubricsCfg.endpoint,
          model: rubricsCfg.defaultModel,
          fetchImpl,
          timeoutMs: perCallTimeoutMs,
        }).catch((err) => ({
          status: "UNKNOWN",
          probability: null,
          model: null,
          latencyMs: 0,
          reason: `evaluator error: ${err?.name ?? "Error"}`,
        }));
        const winner = await Promise.race([call, budgetExpired]);
        if (winner === "budget_exceeded") {
          return {
            status: "UNKNOWN",
            probability: null,
            model: null,
            latencyMs: budgetMs,
            reason: `shadow budget exceeded (${budgetMs}ms)`,
          };
        }
        return winner;
      }),
    );
  } finally {
    clearTimeout(budgetTimer);
  }

  const records = [];
  const failedRubrics = [];
  for (let i = 0; i < rubrics.length; i += 1) {
    const rubric = rubrics[i];
    const effectiveThreshold = resolveEffectiveThreshold(rubric, tuning);
    const verdict = verdicts[i] ?? {};
    const record = {
      ts,
      rubricId: rubric.id,
      ruleId: rubric.ruleId,
      status: verdict.status ?? "UNKNOWN",
      score: verdict.probability ?? verdict.score ?? null,
      threshold: effectiveThreshold ?? null,
      model: verdict.model ?? null,
      latencyMs: verdict.latencyMs ?? 0,
      jevMode: setupCfg.jevMode,
      credentialMode,
      ...(verdict.reason ? { reason: verdict.reason } : {}),
    };
    records.push(record);
    if (record.status === "FAIL") {
      failedRubrics.push(rubric);
    }
  }

  try {
    mkdirSync(cleanDir, { recursive: true, mode: 0o700 });
    const logPath = join(cleanDir, "judgment-shadow.jsonl");
    const lines = records.map((r) => `${JSON.stringify(r)}\n`).join("");
    appendFileSync(logPath, lines, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Shadow logging is best-effort and must not crash Stop.
  }

  return {
    jevMode: setupCfg.jevMode,
    credentialMode,
    records,
    failedRubrics,
  };
}

export function applyJevEscalation(baseResult, jevResult) {
  // Strictly one-way: never downgrade an existing continue decision to allow.
  if (baseResult?.decision === "continue") return baseResult;
  if (
    jevResult?.jevMode === "escalate" &&
    Array.isArray(jevResult.failedRubrics) &&
    jevResult.failedRubrics.length > 0
  ) {
    const ids = jevResult.failedRubrics.map((r) => r.id).join(", ");
    return {
      decision: "continue",
      reason: `Jev runtime judge escalated failing rubric(s): ${ids}. Address the flagged issue or document why it does not apply before finishing.`,
    };
  }
  return baseResult ?? {};
}

async function main() {
  const payload = readStdinJson();
  const cwd =
    typeof payload?.cwd === "string" && payload.cwd.trim()
      ? payload.cwd
      : process.cwd();
  const changedFiles = getChangedFiles(cwd);
  const currentBranch = getCurrentBranch(cwd);
  const addedRuleLines = getAddedRuleLines(cwd, changedFiles);
  const transcriptEntries = readTranscriptEntries(payload?.transcriptPath);
  const lastAssistantText = findLastAssistantText(transcriptEntries);

  let result = evaluateStop(payload, {
    changedFiles,
    lastAssistantText,
    currentBranch,
    transcriptEntries,
    addedRuleLines,
  });

  // Only invoke Jev runtime when PLUGIN_DATA is explicitly set and files changed.
  const pluginDataDir =
    typeof process.env.PLUGIN_DATA === "string"
      ? process.env.PLUGIN_DATA.trim()
      : "";
  if (
    pluginDataDir &&
    changedFiles.length > 0 &&
    payload?.continuationActive !== true &&
    (!payload?.terminationReason || payload.terminationReason === "NO_TOOL_CALL")
  ) {
    const jevResult = await runJevStopShadow({
      dataDir: pluginDataDir,
      env: process.env,
      changedFiles,
      lastAssistantText,
    });
    result = applyJevEscalation(result, jevResult);
  }

  console.log(JSON.stringify(result));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
    );
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  main();
}
