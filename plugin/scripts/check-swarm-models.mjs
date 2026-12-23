#!/usr/bin/env node

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const RELEASES_URL = "https://antigravity.google/api/releases.json";
export const MODELS_DOC_URL = "https://antigravity.google/docs/models.md";
export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CACHE_FILE = join(
  process.env.PLUGIN_DATA || tmpdir(),
  "fullstack-mvp-swarm-models-cache.json",
);
export const DEFAULT_MODEL_GUIDE_PATH = join(
  homedir(),
  ".gemini",
  "antigravity",
  "builtin",
  "skills",
  "antigravity_guide",
  "SKILL.md",
);

const EFFORT_SUFFIX_RE = /-(?:minimal|low|medium|high|xhigh|extra|max)$/i;
const GENERIC_TOKENS = new Set([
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
  "default",
  "fallback",
  "thinking",
  "reasoning",
  "enterprise",
  "only",
  "via",
  "cloud",
  "console",
  "platform",
  "api",
]);

function cleanMarkdownText(value) {
  return String(value ?? "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function addModelTokens(modelName, out) {
  for (const part of String(modelName ?? "").split(/[^a-zA-Z0-9]+/)) {
    const token = part.toLowerCase();
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;
    if (GENERIC_TOKENS.has(token)) continue;
    out.add(token);
  }
}

export function normalizeModelFamily(modelId) {
  return String(modelId ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(EFFORT_SUFFIX_RE, "");
}

export function extractModelFamilies(models = []) {
  const families = new Set();
  for (const item of models) {
    const normalized = normalizeModelFamily(item);
    if (normalized) families.add(normalized);
  }
  return [...families].sort();
}

function splitTopLevelCommas(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of String(text ?? "")) {
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    if (ch === "," && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseModelListCell(cell) {
  const entries = [];
  for (const raw of splitTopLevelCommas(cell)) {
    const cleaned = cleanMarkdownText(raw);
    if (!cleaned) continue;
    const isDefault = /\(default\)/i.test(cleaned);
    const isFallback = /\bfallback\b/i.test(cleaned);
    const name = cleaned.replace(/\s*\([^)]*\)/g, "").trim();
    if (!name) continue;
    entries.push({ name, isDefault, isFallback, raw: cleaned });
  }
  return entries;
}

export function parseModelsMarkdown(markdown) {
  const text = String(markdown ?? "");
  const lines = text.split(/\r?\n/);

  const catalog = [];
  const plannerModels = [];
  const executorModels = [];

  for (const line of lines) {
    if (!line.trim().startsWith("|")) continue;
    const cols = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 3) continue;
    if (cols.every((c) => /^:?-+:?$/.test(c))) continue;

    const firstCol = cleanMarkdownText(cols[0]);
    if (/^orchestrator model\b/i.test(firstCol)) {
      plannerModels.push(...parseModelListCell(cols[2]));
      continue;
    }
    if (/^executor model\b/i.test(firstCol)) {
      executorModels.push(...parseModelListCell(cols[2]));
      continue;
    }

    if (
      cols.length >= 5 &&
      !/^model$/i.test(firstCol) &&
      /[✅❌]/.test(cols[1] + cols[2] + cols[3] + cols[4])
    ) {
      const name = firstCol.replace(/\*\*$/g, "").replace(/\*+$/g, "").trim();
      if (!name) continue;
      catalog.push({
        name,
        freeEligible: cols[1].includes("✅"),
        proEligible: cols[2].includes("✅"),
        ultraEligible: cols[3].includes("✅"),
        enterpriseEligible: cols[4].includes("✅"),
      });
    }
  }

  const flagshipTokenSet = new Set();
  for (const planner of plannerModels) {
    addModelTokens(planner.name, flagshipTokenSet);
  }
  // Keep executor-only default/fallback models out of flagshipTokens.
  const plannerNames = new Set(plannerModels.map((p) => p.name.toLowerCase()));
  for (const exec of executorModels) {
    if (plannerNames.has(exec.name.toLowerCase())) continue;
    const execTokens = new Set();
    addModelTokens(exec.name, execTokens);
    for (const tok of execTokens) {
      flagshipTokenSet.delete(tok);
    }
  }

  const defaultExecutor =
    executorModels.find((m) => m.isDefault)?.name ??
    executorModels[0]?.name ??
    null;
  const fallbackExecutors = executorModels
    .filter((m) => m.isFallback || (defaultExecutor && m.name !== defaultExecutor))
    .map((m) => m.name);

  return {
    catalog,
    plannerModels,
    executorModels,
    defaultExecutor,
    fallbackExecutors,
    flagshipTokens: [...flagshipTokenSet].sort(),
  };
}

export function extractTokensFromGuideFile(guidePath = DEFAULT_MODEL_GUIDE_PATH) {
  try {
    if (!guidePath || !existsSync(guidePath)) return [];
    const markdown = readFileSync(guidePath, "utf8");
    const tokens = new Set();
    const re = /^[-*]\s+\*\*([^*]+)\*\*\s*:\s*(.+)$/gm;
    let match;
    while ((match = re.exec(markdown)) !== null) {
      const [, header, description] = match;
      if (!/\b(?:flagship|frontier|planner)\b/i.test(description)) continue;
      for (const aliasMatch of header.matchAll(/\(([^)]+)\)/g)) {
        addModelTokens(aliasMatch[1].replace(/["'`]/g, ""), tokens);
      }
      addModelTokens(header.replace(/\([^)]*\)/g, " "), tokens);
    }
    return [...tokens].sort();
  } catch {
    return [];
  }
}

export function readModelCache(cacheFile = DEFAULT_CACHE_FILE) {
  try {
    if (!cacheFile || !existsSync(cacheFile)) return null;
    const data = JSON.parse(readFileSync(cacheFile, "utf8"));
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function writeModelCache(cacheFile, data) {
  try {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // Cache writes are best-effort.
  }
}

export function needsRefresh(
  cache,
  { now = Date.now(), ttlMs = DEFAULT_TTL_MS, liveFamilies = [] } = {},
) {
  if (!cache || typeof cache !== "object" || !cache.fetchedAt || !cache.parsed) {
    return { refresh: true, reason: "missing_cache" };
  }

  const known = new Set(cache.knownLiveFamilies ?? []);
  if (liveFamilies.length > 0 && known.size > 0) {
    const unknownFamilies = liveFamilies.filter((f) => !known.has(f));
    if (unknownFamilies.length > 0) {
      return { refresh: true, reason: "new_live_family", unknownFamilies };
    }
  } else if (liveFamilies.length > 0 && known.size === 0) {
    return { refresh: true, reason: "unfingerprinted_live_families" };
  }

  if (now - cache.fetchedAt >= ttlMs) {
    return { refresh: true, reason: "ttl_expired" };
  }

  return { refresh: false, reason: "cache_hit" };
}

async function fetchWithTimeout(fetchImpl, url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function buildModelResolutionSummary(
  cache,
  { cacheStatus = "cache_hit", source = "cache" } = {},
) {
  const parsed = cache?.parsed ?? {
    catalog: [],
    plannerModels: [],
    executorModels: [],
    defaultExecutor: null,
    fallbackExecutors: [],
    flagshipTokens: [],
  };

  return {
    ok: true,
    cacheStatus,
    source,
    fetchedAt: cache?.fetchedAt ?? null,
    contentHash: cache?.contentHash ?? null,
    latestModelRelease: cache?.latestModelRelease ?? null,
    knownLiveFamilies: cache?.knownLiveFamilies ?? [],
    flagshipTokens: parsed.flagshipTokens ?? [],
    defaultExecutor: parsed.defaultExecutor ?? null,
    fallbackExecutors: parsed.fallbackExecutors ?? [],
    plannerModels: (parsed.plannerModels ?? []).map((m) => m.name),
    executorModels: (parsed.executorModels ?? []).map((m) => m.name),
    recommended: {
      tier1Planner:
        parsed.plannerModels?.find((m) => m.isDefault)?.name ??
        parsed.plannerModels?.[0]?.name ??
        null,
      tier2Workhorse: parsed.defaultExecutor ?? null,
      tier3Fast: parsed.defaultExecutor ?? null,
      fallback: parsed.fallbackExecutors ?? [],
    },
  };
}

export async function resolveSwarmModels({
  cacheFile = DEFAULT_CACHE_FILE,
  ttlMs = DEFAULT_TTL_MS,
  liveModels = [],
  forceRefresh = false,
  fetchImpl = globalThis.fetch,
  guidePath = DEFAULT_MODEL_GUIDE_PATH,
  now = Date.now(),
} = {}) {
  const liveFamilies = extractModelFamilies(liveModels);
  const existingCache = readModelCache(cacheFile);
  const check = forceRefresh
    ? { refresh: true, reason: "forced" }
    : needsRefresh(existingCache, { now, ttlMs, liveFamilies });

  if (!check.refresh) {
    return buildModelResolutionSummary(existingCache, {
      cacheStatus: check.reason,
      source: "local_cache",
    });
  }

  try {
    if (typeof fetchImpl !== "function") {
      throw new Error("fetch is unavailable in this Node runtime");
    }

    const relResp = await fetchWithTimeout(fetchImpl, RELEASES_URL, 8000);
    if (!relResp.ok) {
      throw new Error(`releases.json returned HTTP ${relResp.status}`);
    }
    const releases = await relResp.json();
    const contentHash = releases?.contentHash ?? null;
    const latestModelRelease = releases?.latest?.models ?? null;

    const hashMatches =
      existingCache &&
      contentHash &&
      existingCache.contentHash === contentHash &&
      (existingCache.latestModelRelease?.version ?? null) ===
        (latestModelRelease?.version ?? null);

    if (hashMatches && !forceRefresh) {
      const mergedFamilies =
        liveFamilies.length > 0
          ? extractModelFamilies([
              ...(existingCache.knownLiveFamilies ?? []),
              ...liveFamilies,
            ])
          : existingCache.knownLiveFamilies ?? [];
      const updated = {
        ...existingCache,
        fetchedAt: now,
        knownLiveFamilies: mergedFamilies,
      };
      writeModelCache(cacheFile, updated);
      return buildModelResolutionSummary(updated, {
        cacheStatus: "revalidated_hash_match",
        source: "releases_hash",
      });
    }

    const docResp = await fetchWithTimeout(fetchImpl, MODELS_DOC_URL, 10000);
    if (!docResp.ok) {
      throw new Error(`models.md returned HTTP ${docResp.status}`);
    }
    const markdown = await docResp.text();
    const parsed = parseModelsMarkdown(markdown);
    if (parsed.plannerModels.length === 0 && parsed.executorModels.length === 0) {
      throw new Error("Parsed models.md returned empty planner/executor tables");
    }

    const updated = {
      schemaVersion: 1,
      fetchedAt: now,
      contentHash,
      latestModelRelease,
      knownLiveFamilies:
        liveFamilies.length > 0
          ? liveFamilies
          : existingCache?.knownLiveFamilies ?? [],
      parsed,
    };
    writeModelCache(cacheFile, updated);
    return buildModelResolutionSummary(updated, {
      cacheStatus: "refreshed",
      source: "live_docs",
    });
  } catch (err) {
    if (existingCache?.parsed) {
      return {
        ...buildModelResolutionSummary(existingCache, {
          cacheStatus: "stale_cache_fallback",
          source: "local_cache",
        }),
        warning: String(err?.message ?? err),
      };
    }

    const fallbackTokens = extractTokensFromGuideFile(guidePath);
    return {
      ok: true,
      cacheStatus: "offline_guide_fallback",
      source: "antigravity_guide",
      fetchedAt: null,
      contentHash: null,
      latestModelRelease: null,
      knownLiveFamilies: liveFamilies,
      flagshipTokens: fallbackTokens,
      defaultExecutor: null,
      fallbackExecutors: [],
      plannerModels: [],
      executorModels: [],
      recommended: {
        tier1Planner: null,
        tier2Workhorse: null,
        tier3Fast: null,
        fallback: [],
      },
      warning: String(err?.message ?? err),
    };
  }
}

function formatSummaryText(summary) {
  const lines = [
    `Status: ${summary.cacheStatus} (source: ${summary.source})`,
    `Latest release: ${summary.latestModelRelease?.version ?? "—"} (${summary.latestModelRelease?.date ?? "—"})`,
    `Default executor (Tier 2/3): ${summary.recommended?.tier2Workhorse ?? "—"}`,
    `Fallback executor(s): ${(summary.fallbackExecutors ?? []).join(", ") || "—"}`,
    `Planner / Tier 1 models: ${(summary.plannerModels ?? []).join(", ") || "—"}`,
    `Flagship guard tokens: ${(summary.flagshipTokens ?? []).join(", ") || "—"}`,
  ];
  if (summary.warning) {
    lines.push(`Warning: ${summary.warning}`);
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const args = {
    json: false,
    force: false,
    liveModels: [],
    cacheFile: DEFAULT_CACHE_FILE,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--json") {
      args.json = true;
    } else if (token === "--force") {
      args.force = true;
    } else if (token === "--live-models" && i + 1 < argv.length) {
      args.liveModels = argv[i + 1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      i += 1;
    } else if (token === "--cache-file" && i + 1 < argv.length) {
      args.cacheFile = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const summary = await resolveSwarmModels({
    cacheFile: args.cacheFile,
    liveModels: args.liveModels,
    forceRefresh: args.force,
  });
  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatSummaryText(summary));
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  main();
}
