#!/usr/bin/env node

import {
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runAgyUsage } from "../scripts/check-swarm-quota.mjs";
import {
  DEFAULT_CACHE_FILE as DEFAULT_MODEL_CACHE_FILE,
  readModelCache,
} from "../scripts/check-swarm-models.mjs";

const DEFAULT_MODEL_GUIDE_PATH = join(
  homedir(),
  ".gemini",
  "antigravity",
  "builtin",
  "skills",
  "antigravity_guide",
  "SKILL.md",
);

const FLAGSHIP_DESCRIPTION_RE = /\b(?:flagship|frontier|planner)\b/i;
const GENERIC_HEADER_WORDS = new Set([
  "gemini",
  "claude",
  "gpt",
  "openai",
  "anthropic",
  "google",
  "model",
  "models",
  "the",
  "and",
  "for",
  "of",
  "with",
  "new",
  "legacy",
  "tier",
  "level",
  "levels",
  "thinking",
  "reasoning",
  "mode",
  "series",
  "family",
  "preview",
  "latest",
  "alpha",
  "beta",
  "v",
]);

const guideTokenCache = new Map();

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function addCleanHeaderTokens(raw, out) {
  for (const part of String(raw).split(/[^a-zA-Z0-9]+/)) {
    const token = part.toLowerCase();
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;
    if (GENERIC_HEADER_WORDS.has(token)) continue;
    out.add(token);
  }
}

export function extractFlagshipTokensFromGuide(markdown) {
  const tokens = new Set();
  const lines = String(markdown ?? "").split(/\r?\n/);
  const bullets = [];
  let current = null;

  for (const line of lines) {
    if (/^[-*]\s+/.test(line)) {
      if (current) bullets.push(current);
      current = line;
    } else if (current && (/^\s+\S/.test(line) || line.trim().length === 0)) {
      if (line.trim().length === 0) {
        bullets.push(current);
        current = null;
      } else {
        current += ` ${line.trim()}`;
      }
    } else if (current) {
      bullets.push(current);
      current = null;
    }
  }
  if (current) bullets.push(current);

  for (const bullet of bullets) {
    const match = bullet.match(/^[-*]\s+\*\*([^*]+)\*\*\s*:\s*(.+)$/);
    if (!match) continue;
    const [, header, description] = match;
    if (!FLAGSHIP_DESCRIPTION_RE.test(description)) continue;

    for (const aliasMatch of header.matchAll(/\(([^)]+)\)/g)) {
      const cleanedAlias = aliasMatch[1].replace(/["'`]/g, "");
      addCleanHeaderTokens(cleanedAlias, tokens);
    }

    const headerWithoutParens = header.replace(/\([^)]*\)/g, " ");
    addCleanHeaderTokens(headerWithoutParens, tokens);
  }

  return [...tokens];
}

export function loadDynamicFlagshipTokens({
  guidePath = process.env.ANTIGRAVITY_MODEL_GUIDE_PATH ||
    DEFAULT_MODEL_GUIDE_PATH,
} = {}) {
  try {
    if (!guidePath || !existsSync(guidePath)) return [];
    const mtimeMs = statSync(guidePath).mtimeMs;
    const cached = guideTokenCache.get(guidePath);
    if (cached && cached.mtimeMs === mtimeMs) {
      return cached.tokens;
    }
    const markdown = readFileSync(guidePath, "utf8");
    const tokens = extractFlagshipTokensFromGuide(markdown);
    guideTokenCache.set(guidePath, { mtimeMs, tokens });
    return tokens;
  } catch {
    return [];
  }
}

export function loadModelFlagshipTokens({
  modelCacheFile = DEFAULT_MODEL_CACHE_FILE,
  guidePath,
  includeCache = guidePath === undefined,
} = {}) {
  const merged = new Set(loadDynamicFlagshipTokens({ guidePath }));
  if (includeCache) {
    const modelCache = readModelCache(modelCacheFile);
    const cachedTokens = modelCache?.parsed?.flagshipTokens;
    if (Array.isArray(cachedTokens)) {
      for (const token of cachedTokens) {
        if (typeof token === "string" && token.length >= 2) {
          merged.add(token.toLowerCase());
        }
      }
    }
  }
  return [...merged];
}

function readStdinJson() {
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function mapModelToPoolKey(model) {
  if (/claude|opus|sonnet|gpt|^o[134]/i.test(model)) return "claude_gpt";
  if (/gemini|orchestrator/i.test(model)) return "gemini";
  return null;
}

export function isTier1FlagshipModel(model, { extraFlagshipTokens = [] } = {}) {
  const normalized = String(model ?? "");
  if (/\b(?:opus|pro|ultra|flagship|frontier|orchestrator)\b/i.test(normalized)) {
    return true;
  }
  if (extraFlagshipTokens.length === 0) return false;
  const escaped = extraFlagshipTokens
    .filter((t) => typeof t === "string" && t.length >= 2)
    .map(escapeRegExp);
  if (escaped.length === 0) return false;
  const dynamicRe = new RegExp(`\\b(?:${escaped.join("|")})\\b`, "i");
  return dynamicRe.test(normalized);
}

function isMonitorWorker(name) {
  return /^monitor(?:-\d+)?$/i.test(String(name ?? "").trim());
}

function isHeavyModelForMonitor(model, options) {
  return (
    isTier1FlagshipModel(model, options) || /\b(?:xhigh|high)\b/i.test(model)
  );
}

export function evaluateSwarmCall(
  toolName,
  args,
  { quotaSummary, guidePath, modelCacheFile, extraFlagshipTokens } = {},
) {
  if (toolName === "swarm_wait") {
    return {
      decision: "deny",
      reason:
        "Blocked by swarm-guard hook: reactive delegation forbids calling `swarm_wait`. End your turn so the system wakes you automatically.",
    };
  }

  if (toolName !== "swarm") {
    return { decision: "allow" };
  }

  const action = args?.action ?? "";
  const model = String(args?.model ?? "").trim();
  if (action === "add" && model.length === 0) {
    return {
      decision: "deny",
      reason:
        'Blocked by swarm-guard hook: `swarm{action:"add"}` requires an explicit `model` mapped by task weight (Tier 1/2/3). Run `swarm{action:"models", all:true}` and follow `fullstack-mvp-kit` `skills/swarm/SKILL.md` instead of inheriting the coordinator model.',
    };
  }
  if ((action !== "add" && action !== "model") || model.length === 0) {
    return { decision: "allow" };
  }

  const flagshipTokens =
    extraFlagshipTokens ??
    loadModelFlagshipTokens({
      modelCacheFile,
      guidePath,
      includeCache: modelCacheFile !== undefined || guidePath === undefined,
    });
  const tierOptions = { extraFlagshipTokens: flagshipTokens };

  if (isMonitorWorker(args?.name) && isHeavyModelForMonitor(model, tierOptions)) {
    return {
      decision: "deny",
      reason: `Blocked by swarm-guard hook: worker "${args.name}" is a lightweight stall monitor and must use a Tier 3 Low/Medium model, not "${model}".`,
    };
  }

  const poolKey = mapModelToPoolKey(model);
  if (poolKey && quotaSummary?.ok && Array.isArray(quotaSummary.pools)) {
    const pool = quotaSummary.pools.find((p) => p.key === poolKey);
    if (pool && pool.available === false) {
      const fiveHourLabel = pool.fiveHourDisabled
        ? "disabled"
        : `${pool.fiveHourPct}%`;
      return {
        decision: "deny",
        reason: `Blocked by swarm-guard hook: model "${model}" belongs to ${pool.name}, which is currently exhausted (weekly: ${pool.weeklyPct}%, 5h: ${fiveHourLabel}). Use an available pool or pause until reset.`,
      };
    }
  }

  if (isTier1FlagshipModel(model, tierOptions)) {
    return {
      decision: "force_ask",
      reason: `Strict Tier 1 Policy: model "${model}" is a flagship Tier 1 model. Confirm explicit user approval before spawning or switching to it.`,
    };
  }

  return { decision: "allow" };
}

export function loadCachedQuotaSummary({
  cacheFile = join(
    process.env.PLUGIN_DATA || tmpdir(),
    "fullstack-mvp-swarm-quota-cache.json",
  ),
  ttlMs = 60000,
  runAgyUsageImpl = runAgyUsage,
} = {}) {
  try {
    if (existsSync(cacheFile)) {
      const cached = JSON.parse(readFileSync(cacheFile, "utf8"));
      if (
        cached &&
        typeof cached.fetchedAt === "number" &&
        Date.now() - cached.fetchedAt < ttlMs &&
        cached.summary?.ok
      ) {
        return cached.summary;
      }
    }
  } catch {
    // Ignore malformed cache and refresh below.
  }

  const summary = runAgyUsageImpl();
  if (summary?.ok) {
    try {
      writeFileSync(
        cacheFile,
        JSON.stringify({ fetchedAt: Date.now(), summary }),
        "utf8",
      );
    } catch {
      // Cache write is best-effort.
    }
  }
  return summary;
}

function main() {
  const payload = readStdinJson();
  const toolName = payload?.toolCall?.name ?? "";
  const args = payload?.toolCall?.args ?? {};
  const action = args?.action ?? "";
  const model = String(args?.model ?? "").trim();

  const needsQuota =
    toolName === "swarm" &&
    (action === "add" || action === "model") &&
    model.length > 0;
  const quotaSummary = needsQuota ? loadCachedQuotaSummary() : undefined;

  console.log(
    JSON.stringify(evaluateSwarmCall(toolName, args, { quotaSummary })),
  );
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
