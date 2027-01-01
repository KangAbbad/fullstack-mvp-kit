#!/usr/bin/env node

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, "..");
const DEFAULT_RUBRICS_PATH = join(PLUGIN_ROOT, "policy", "judgment-rubrics.json");

export const CALIBRATION_MIN_SAMPLES = 25;
export const NOISY_MIN_SAMPLES = 10;
export const NOISY_TRIGGER_RATE = 0.4;
export const HIGH_UNKNOWN_RATE = 0.2;
export const THRESHOLD_STEP = 0.05;
export const THRESHOLD_MAX = 0.9;
export const TUNE_COOLDOWN_MS = 86_400_000;
const MAX_HISTORY_ENTRIES = 100;

function percentile(sortedNumbers, ratio) {
  if (sortedNumbers.length === 0) return null;
  const idx = Math.min(
    sortedNumbers.length - 1,
    Math.max(0, Math.ceil(sortedNumbers.length * ratio) - 1),
  );
  return sortedNumbers[idx];
}

export function loadPluginRubrics(rubricsPath = DEFAULT_RUBRICS_PATH) {
  try {
    const parsed = JSON.parse(readFileSync(rubricsPath, "utf8"));
    return Array.isArray(parsed?.rubrics) ? parsed.rubrics : [];
  } catch {
    return [];
  }
}

export function readShadowLogEntries(dataDir) {
  const cleanDir = typeof dataDir === "string" ? dataDir.trim() : "";
  if (!cleanDir) return [];
  const logPath = join(cleanDir, "judgment-shadow.jsonl");
  if (!existsSync(logPath)) return [];
  const entries = [];
  try {
    const lines = readFileSync(logPath, "utf8").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === "object" && typeof obj.rubricId === "string") {
          entries.push(obj);
        }
      } catch {
        // Ignore malformed JSONL line.
      }
    }
  } catch {
    return [];
  }
  return entries;
}

export function readJudgmentTuning(dataDir) {
  const fallback = {
    schemaVersion: 1,
    overrides: {},
    history: [],
    lastCheckedAt: null,
  };
  const cleanDir = typeof dataDir === "string" ? dataDir.trim() : "";
  if (!cleanDir) return fallback;
  const tuningPath = join(cleanDir, "judgment-tuning.json");
  if (!existsSync(tuningPath)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(tuningPath, "utf8"));
    if (!parsed || typeof parsed !== "object") return fallback;
    const overrides =
      parsed.overrides && typeof parsed.overrides === "object"
        ? parsed.overrides
        : {};
    const history = Array.isArray(parsed.history) ? parsed.history : [];
    return {
      schemaVersion: 1,
      overrides: { ...overrides },
      history: [...history],
      lastCheckedAt:
        typeof parsed.lastCheckedAt === "number" ? parsed.lastCheckedAt : null,
    };
  } catch {
    return fallback;
  }
}

export function writeJudgmentTuning(dataDir, tuning) {
  const cleanDir = typeof dataDir === "string" ? dataDir.trim() : "";
  if (!cleanDir) return;
  mkdirSync(cleanDir, { recursive: true, mode: 0o700 });
  const tuningPath = join(cleanDir, "judgment-tuning.json");
  const payload = {
    schemaVersion: 1,
    overrides: tuning?.overrides ?? {},
    history: Array.isArray(tuning?.history)
      ? tuning.history.slice(-MAX_HISTORY_ENTRIES)
      : [],
    lastCheckedAt:
      typeof tuning?.lastCheckedAt === "number" ? tuning.lastCheckedAt : null,
  };
  writeFileSync(tuningPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

// Strictly upward-only: runtime overrides may raise a noisy threshold, never lower a repo threshold.
export function resolveEffectiveThreshold(rubric, tuning = null) {
  const base =
    typeof rubric?.threshold === "number" && Number.isFinite(rubric.threshold)
      ? rubric.threshold
      : 0.65;
  const rawOverride = tuning?.overrides?.[rubric?.id]?.threshold;
  if (typeof rawOverride === "number" && Number.isFinite(rawOverride)) {
    return Math.min(THRESHOLD_MAX, Math.max(base, rawOverride));
  }
  return base;
}

export function analyzeShadowEntries(entries, { rubrics = [], tuning = null } = {}) {
  const rubricMap = new Map(rubrics.map((r) => [r.id, r]));
  const buckets = new Map();

  for (const r of rubrics) {
    buckets.set(r.id, {
      rubricId: r.id,
      ruleId: r.ruleId ?? null,
      entries: [],
    });
  }

  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = String(entry?.rubricId ?? "").trim();
    if (!id) continue;
    if (!buckets.has(id)) {
      buckets.set(id, {
        rubricId: id,
        ruleId: entry.ruleId ?? rubricMap.get(id)?.ruleId ?? null,
        entries: [],
      });
    }
    buckets.get(id).entries.push(entry);
  }

  const summaries = [];
  for (const [rubricId, bucket] of buckets) {
    const rubric = rubricMap.get(rubricId) ?? { id: rubricId, threshold: 0.65 };
    const baseThreshold =
      typeof rubric.threshold === "number" ? rubric.threshold : 0.65;
    const effectiveThreshold = resolveEffectiveThreshold(rubric, tuning);

    let unknownCount = 0;
    let legacyNullCount = 0;
    let passCount = 0;
    let failCount = 0;
    const scores = [];
    const latencies = [];

    for (const item of bucket.entries) {
      if (typeof item.latencyMs === "number" && Number.isFinite(item.latencyMs)) {
        latencies.push(item.latencyMs);
      }
      if (item.status === "UNKNOWN") {
        unknownCount += 1;
        continue;
      }
      if (typeof item.score === "number" && Number.isFinite(item.score)) {
        scores.push(item.score);
        if (item.score >= effectiveThreshold) {
          failCount += 1;
        } else {
          passCount += 1;
        }
      } else {
        legacyNullCount += 1;
      }
    }

    const validCount = scores.length;
    const totalCount = bucket.entries.length;
    const triggerRate = validCount > 0 ? failCount / validCount : 0;
    const unknownRate = totalCount > 0 ? unknownCount / totalCount : 0;
    const sortedScores = [...scores].sort((a, b) => a - b);
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0;

    const flags = [];
    if (validCount >= CALIBRATION_MIN_SAMPLES && unknownRate < 0.1) {
      flags.push("ready_for_calibration");
    }
    if (validCount >= NOISY_MIN_SAMPLES && triggerRate > NOISY_TRIGGER_RATE) {
      flags.push("likely_noisy_fp");
    }
    if (totalCount >= NOISY_MIN_SAMPLES && unknownRate > HIGH_UNKNOWN_RATE) {
      flags.push("high_unknown_rate");
    }

    summaries.push({
      rubricId,
      ruleId: bucket.ruleId,
      totalCount,
      validCount,
      legacyNullCount,
      unknownCount,
      passCount,
      failCount,
      triggerRate: Number(triggerRate.toFixed(3)),
      unknownRate: Number(unknownRate.toFixed(3)),
      p50Score: percentile(sortedScores, 0.5),
      p90Score: percentile(sortedScores, 0.9),
      maxScore: sortedScores.length > 0 ? sortedScores[sortedScores.length - 1] : null,
      avgLatencyMs,
      baseThreshold,
      effectiveThreshold,
      flags,
    });
  }

  return {
    totalEntries: Array.isArray(entries) ? entries.length : 0,
    totalValidEntries: summaries.reduce((acc, s) => acc + s.validCount, 0),
    readyCount: summaries.filter((s) => s.flags.includes("ready_for_calibration"))
      .length,
    noisyCount: summaries.filter((s) => s.flags.includes("likely_noisy_fp")).length,
    highUnknownCount: summaries.filter((s) => s.flags.includes("high_unknown_rate"))
      .length,
    rubrics: summaries,
  };
}

export function applyNoisyThresholdAutoTune({
  dataDir,
  rubrics = loadPluginRubrics(),
  now = Date.now(),
  cooldownMs = TUNE_COOLDOWN_MS,
  dryRun = false,
} = {}) {
  const entries = readShadowLogEntries(dataDir);
  const tuning = readJudgmentTuning(dataDir);
  const report = analyzeShadowEntries(entries, { rubrics, tuning });
  const adjustments = [];
  const ts = new Date(now).toISOString();

  for (const stat of report.rubrics) {
    if (!stat.flags.includes("likely_noisy_fp")) continue;
    if (stat.effectiveThreshold >= THRESHOLD_MAX) continue;

    const prevOverride = tuning.overrides[stat.rubricId];
    const lastAdjustedAt =
      typeof prevOverride?.adjustedAtMs === "number"
        ? prevOverride.adjustedAtMs
        : -Infinity;
    if (now - lastAdjustedAt < cooldownMs && now >= lastAdjustedAt) {
      continue;
    }

    const nextThreshold = Math.min(
      THRESHOLD_MAX,
      Number((stat.effectiveThreshold + THRESHOLD_STEP).toFixed(2)),
    );
    if (nextThreshold <= stat.effectiveThreshold) continue;

    const adj = {
      ts,
      rubricId: stat.rubricId,
      from: stat.effectiveThreshold,
      to: nextThreshold,
      reason: "likely_noisy_fp",
      validCount: stat.validCount,
      triggerRate: stat.triggerRate,
    };
    adjustments.push(adj);
    tuning.overrides[stat.rubricId] = {
      threshold: nextThreshold,
      adjustedAt: ts,
      adjustedAtMs: now,
      reason: "likely_noisy_fp",
      validCount: stat.validCount,
      triggerRate: stat.triggerRate,
    };
    tuning.history.push(adj);
  }

  if (adjustments.length > 0 && !dryRun) {
    tuning.lastCheckedAt = now;
    try {
      writeJudgmentTuning(dataDir, tuning);
    } catch {
      // Best-effort runtime tuning persistence; never crash SessionStart.
    }
  }

  return { report, adjustments, tuning };
}

function formatReportTable(result) {
  const { report, adjustments } = result;
  const lines = [
    `Total shadow entries: ${report.totalEntries} (valid numeric: ${report.totalValidEntries})`,
    `Flags: ready=${report.readyCount}, noisy=${report.noisyCount}, high_unknown=${report.highUnknownCount}`,
    "",
    "| Rubric | Valid | Null | Unk | Trigger % | Base | Effective | Flags |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |",
  ];
  for (const s of report.rubrics) {
    const trigPct = `${Math.round(s.triggerRate * 100)}%`;
    lines.push(
      `| ${s.rubricId} | ${s.validCount} | ${s.legacyNullCount} | ${s.unknownCount} | ${trigPct} | ${s.baseThreshold.toFixed(2)} | ${s.effectiveThreshold.toFixed(2)} | ${s.flags.join(", ") || "—"} |`,
    );
  }
  if (adjustments.length > 0) {
    lines.push("");
    lines.push("Threshold auto-adjustments:");
    for (const a of adjustments) {
      lines.push(
        `- ${a.rubricId}: ${a.from.toFixed(2)} -> ${a.to.toFixed(2)} (${a.reason}, ${a.validCount} samples, ${Math.round(a.triggerRate * 100)}%)`,
      );
    }
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const args = {
    json: false,
    applyTuning: false,
    dataDir: process.env.PLUGIN_DATA || "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === "--json") args.json = true;
    else if (tok === "--apply-tuning") args.applyTuning = true;
    else if (tok === "--data-dir" && i + 1 < argv.length) {
      args.dataDir = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const result = applyNoisyThresholdAutoTune({
    dataDir: args.dataDir,
    dryRun: !args.applyTuning,
  });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatReportTable(result));
  }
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
