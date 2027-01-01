#!/usr/bin/env node
// Shadow-mode judgment evaluator (TypeSafe AI Jev). One-way escalation only.
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTypesafeApiKey } from "./secret-store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const RUBRICS_PATH = join(ROOT, "plugin/policy/judgment-rubrics.json");
const FIXTURES_DIR = join(ROOT, "evals/fixtures/judgment");

export function redactSecrets(text) {
  if (text === undefined || text === null) return "";
  let out = typeof text === "string" ? text : JSON.stringify(text);
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED]");
  out = out.replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, "[REDACTED]");
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "[REDACTED]");
  out = out.replace(/\b[A-Za-z0-9_]*(?:API_KEY|TOKEN|SECRET|PASSWORD)\s*[=:]\s*["']?[^\s"',;]+["']?/gi, "[REDACTED]");
  out = out.replace(/\bgh[ops]_[A-Za-z0-9]{16,}/g, "[REDACTED]");
  out = out.replace(/\bsb_secret_[A-Za-z0-9_-]{8,}/g, "[REDACTED]");
  out = out.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "[REDACTED]");
  out = out.replace(/\bts_[A-Za-z0-9_-]{16,}/g, "[REDACTED]");
  return out;
}

const ESCALATIONS = new Set(["force_ask", "continue"]);

// Jev can only escalate an "allow"; it can never downgrade anything.
export function applyJudgmentEscalation(deterministicDecision, judgmentVerdict) {
  if (deterministicDecision !== "allow") return deterministicDecision;
  if (judgmentVerdict?.status === "FAIL" && ESCALATIONS.has(judgmentVerdict.escalateTo)) {
    return judgmentVerdict.escalateTo;
  }
  return "allow";
}

// Same as above but keeps the verdict status so UNKNOWN is never reported as a verified pass.
export function resolveJudgment(deterministicDecision, judgmentVerdict) {
  return {
    decision: applyJudgmentEscalation(deterministicDecision, judgmentVerdict),
    judgmentStatus: judgmentVerdict?.status ?? "UNKNOWN",
  };
}

export async function evaluateRubricWithJev({ rubric, state, apiKey, endpoint, model, fetchImpl, timeoutMs } = {}) {
  const start = Date.now();
  const unknown = (reason) => ({ status: "UNKNOWN", probability: null, reason, latencyMs: Date.now() - start, usage: null });
  if (!apiKey) return unknown("missing API key");
  if (!rubric?.id) return unknown("invalid rubric");
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return unknown("no fetch implementation");
  const body = {
    model,
    state: redactSecrets(state),
    questions: { [rubric.id]: { type: "noul", instructions: rubric.instructions } },
  };
  let res;
  try {
    res = await doFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs ?? 8000),
    });
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    return unknown(timedOut ? "timeout" : `network error: ${err?.name ?? "Error"}`);
  }
  if (!res || res.status !== 200) return unknown(`HTTP ${res?.status ?? "none"}`);
  let data;
  try {
    data = JSON.parse(await res.text());
  } catch {
    return unknown("malformed JSON response");
  }
  const p = data?.answers?.[rubric.id]?.noul;
  if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1) return unknown("missing or invalid noul value");
  const triggered = p >= rubric.threshold;
  return {
    status: triggered ? "FAIL" : "PASS",
    probability: p,
    triggered,
    escalateTo: triggered ? rubric.escalateTo : null,
    latencyMs: Date.now() - start,
    model: data.model,
    usage: data.usage ?? null,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const offline = args.includes("--offline");
  const strict = args.includes("--strict");
  const ti = args.indexOf("--threshold");
  const thresholdOverride = ti >= 0 ? Number(args[ti + 1]) : null;
  if (ti >= 0 && !Number.isFinite(thresholdOverride)) {
    console.error("--threshold requires a number");
    process.exit(2);
  }
  const config = JSON.parse(readFileSync(RUBRICS_PATH, "utf8"));
  const rubrics = new Map(config.rubrics.map((r) => [r.id, r]));
  const files = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith(".json")).sort();
  const keyInfo = offline
    ? { apiKey: "", source: "offline", masked: "" }
    : resolveTypesafeApiKey();
  const apiKey = keyInfo.apiKey || undefined;
  const CREDENTIAL_MODES = {
    env: "env",
    plugin_data: "plugin_data",
    offline: "offline",
    unset: "unset",
  };
  const credentialMode = CREDENTIAL_MODES[keyInfo.source] ?? "unset";
  const results = [];
  for (const file of files) {
    const fx = JSON.parse(readFileSync(join(FIXTURES_DIR, file), "utf8"));
    const base = rubrics.get(fx.rubricId);
    if (!base) {
      results.push({ file, rubricId: fx.rubricId, label: fx.label, status: "UNKNOWN", reason: "unknown rubric", latencyMs: 0, usage: null, probability: null });
      continue;
    }
    const rubric = thresholdOverride === null ? base : { ...base, threshold: thresholdOverride };
    const v = await evaluateRubricWithJev({ rubric, state: fx.state, apiKey, endpoint: config.endpoint, model: config.defaultModel });
    results.push({ file, rubricId: fx.rubricId, label: fx.label, ...v });
  }
  const m = { TP: 0, FP: 0, TN: 0, FN: 0, UNKNOWN: 0 };
  let latency = 0, inTok = 0, outTok = 0, mismatches = 0;
  for (const r of results) {
    const violation = r.label === "violation";
    if (r.status === "UNKNOWN") { m.UNKNOWN++; mismatches++; }
    else if (r.status === "FAIL") { violation ? m.TP++ : (m.FP++, mismatches++); }
    else { violation ? (m.FN++, mismatches++) : m.TN++; }
    latency += r.latencyMs ?? 0;
    inTok += r.usage?.input_tokens ?? 0;
    outTok += r.usage?.output_tokens ?? 0;
  }
  const precision = m.TP + m.FP ? m.TP / (m.TP + m.FP) : null;
  const recall = m.TP + m.FN ? m.TP / (m.TP + m.FN) : null;
  const summary = { mode: strict ? "strict" : "shadow", offline, credentialMode, ...m, precision, recall, totalLatencyMs: latency, inputTokens: inTok, outputTokens: outTok, mismatches };
  if (json) {
    console.log(JSON.stringify({ summary, results }, null, 2));
  } else {
    for (const r of results) {
      const p = r.probability === null || r.probability === undefined ? "n/a" : r.probability.toFixed(3);
      console.log(`[${r.status}] ${r.file} label=${r.label} p=${p} ${r.latencyMs}ms${r.reason ? ` (${r.reason})` : ""}`);
    }
    console.log(`TP=${m.TP} FP=${m.FP} TN=${m.TN} FN=${m.FN} UNKNOWN=${m.UNKNOWN}`);
    console.log(`precision=${precision ?? "n/a"} recall=${recall ?? "n/a"}`);
    console.log(`latency total=${latency}ms avg=${results.length ? Math.round(latency / results.length) : 0}ms; tokens in=${inTok} out=${outTok}`);
  }
  process.exit(strict && mismatches > 0 ? 1 : 0);
}

if (isMainModule()) await main();
