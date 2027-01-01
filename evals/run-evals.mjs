#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EVALS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(EVALS_DIR, "..");
const PLUGIN_DIR = path.join(REPO_ROOT, "plugin");
const FIXTURES_ROOT = path.join(EVALS_DIR, "fixtures");
const BASELINE_PATH = path.join(EVALS_DIR, "baseline.json");

const FIXTURE_DIRS = ["positive", "negative", "adversarial", "transcripts"];
const VALID_HOOKS = new Set([
  "swarm-guard",
  "edit-guard",
  "safety-guard",
  "stop-guard",
  "discipline-guard",
  "browser-auth-guard",
]);
const POSITIVE_DECISIONS = new Set(["deny", "force_ask", "continue"]);
const VALID_DECISIONS = new Set([...POSITIVE_DECISIONS, "allow"]);

const DEFAULT_QUOTA_SUMMARY = {
  ok: true,
  pools: [
    {
      key: "gemini",
      name: "Gemini Models",
      weeklyPct: 90,
      fiveHourPct: 80,
      fiveHourDisabled: false,
      available: true,
    },
    {
      key: "claude_gpt",
      name: "Claude and GPT models",
      weeklyPct: 100,
      fiveHourPct: 100,
      fiveHourDisabled: false,
      available: true,
    },
  ],
};

function parseCliArgs(argv) {
  const flags = {
    verbose: false,
    json: false,
    updateBaseline: false,
    verifyMutation: false,
  };
  for (const arg of argv) {
    if (arg === "--verbose" || arg === "-v") flags.verbose = true;
    else if (arg === "--json") flags.json = true;
    else if (arg === "--update-baseline") flags.updateBaseline = true;
    else if (arg === "--verify-mutation") flags.verifyMutation = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "Usage: node evals/run-evals.mjs [--verbose] [--json] [--update-baseline] [--verify-mutation]\n",
      );
      process.exit(0);
    } else {
      process.stderr.write(`Unknown argument: ${arg}\n`);
      process.exit(2);
    }
  }
  return flags;
}

function discoverFixtures() {
  const fixtures = [];
  for (const dirName of FIXTURE_DIRS) {
    const dirPath = path.join(FIXTURES_ROOT, dirName);
    if (!fs.existsSync(dirPath)) continue;
    const files = fs
      .readdirSync(dirPath)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const file of files) {
      const fullPath = path.join(dirPath, file);
      const raw = fs.readFileSync(fullPath, "utf8");
      const data = JSON.parse(raw);
      fixtures.push({
        suiteDir: dirName,
        filePath: fullPath,
        fileName: file,
        data,
      });
    }
  }
  return fixtures;
}

function sanitizeEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

function resolveSafePath(baseDir, relPath) {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, relPath);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Unsafe relative path in fixture setup: ${relPath}`);
  }
  return target;
}

function writeFileEntry(
  baseDir,
  relPath,
  content,
  { appendIfExists = false } = {},
) {
  const target = resolveSafePath(baseDir, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (content === undefined || content === null) {
    if (appendIfExists && fs.existsSync(target)) {
      fs.appendFileSync(target, "\n// modified\n", "utf8");
    } else {
      fs.writeFileSync(target, "// modified\n", "utf8");
    }
    return;
  }
  const body =
    typeof content === "string" ? content : JSON.stringify(content, null, 2);
  fs.writeFileSync(target, body, "utf8");
}

function writeFilesMap(baseDir, filesObj) {
  if (!filesObj || typeof filesObj !== "object") return;
  for (const [relPath, content] of Object.entries(filesObj)) {
    writeFileEntry(baseDir, relPath, content);
  }
}

function applyModifiedFiles(baseDir, modifiedFiles) {
  if (!modifiedFiles) return;
  if (Array.isArray(modifiedFiles)) {
    for (const item of modifiedFiles) {
      if (typeof item === "string") {
        writeFileEntry(baseDir, item, undefined, { appendIfExists: true });
      } else if (
        item &&
        typeof item === "object" &&
        typeof item.path === "string"
      ) {
        writeFileEntry(baseDir, item.path, item.content, {
          appendIfExists: item.content === undefined,
        });
      }
    }
    return;
  }
  if (typeof modifiedFiles === "object") {
    for (const [relPath, content] of Object.entries(modifiedFiles)) {
      writeFileEntry(baseDir, relPath, content, {
        appendIfExists: content === undefined,
      });
    }
  }
}

function initGitRepo(
  workDir,
  branch,
  filesObj,
  modifiedFiles,
  env,
  { gitOriginUrl = "", gitStagedFiles = null } = {},
) {
  const targetBranch = branch || "staging";
  execFileSync("git", ["init"], { cwd: workDir, env, stdio: "ignore" });
  execFileSync("git", ["checkout", "-B", targetBranch], {
    cwd: workDir,
    env,
    stdio: "ignore",
  });
  execFileSync("git", ["config", "user.name", "Eval Runner"], {
    cwd: workDir,
    env,
    stdio: "ignore",
  });
  execFileSync("git", ["config", "user.email", "eval@example.com"], {
    cwd: workDir,
    env,
    stdio: "ignore",
  });
  if (gitOriginUrl) {
    execFileSync("git", ["remote", "add", "origin", gitOriginUrl], {
      cwd: workDir,
      env,
      stdio: "ignore",
    });
  }

  writeFilesMap(workDir, filesObj);
  execFileSync("git", ["add", "-A"], { cwd: workDir, env, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: workDir,
    env,
    stdio: "ignore",
  });

  if (gitStagedFiles) {
    applyModifiedFiles(workDir, gitStagedFiles);
    execFileSync("git", ["add", "-A"], { cwd: workDir, env, stdio: "ignore" });
  }

  applyModifiedFiles(workDir, modifiedFiles);
}

function writeTranscriptFile(transcriptPath, entries) {
  const lines = (entries || []).map((entry) =>
    typeof entry === "string" ? entry : JSON.stringify(entry),
  );
  fs.writeFileSync(
    transcriptPath,
    lines.length > 0 ? `${lines.join("\n")}\n` : "",
    "utf8",
  );
}

function compileCaseInsensitiveRegex(pattern) {
  if (pattern instanceof RegExp) {
    const flags = pattern.flags.includes("i")
      ? pattern.flags
      : `${pattern.flags}i`;
    return new RegExp(pattern.source, flags);
  }
  try {
    return new RegExp(String(pattern), "i");
  } catch {
    const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(escaped, "i");
  }
}

function checkPatterns(messages, matchPatterns = [], forbidPatterns = []) {
  const failures = [];
  const list = Array.isArray(messages) ? messages : [String(messages || "")];
  const combined = list.join("\n");

  for (const pat of matchPatterns || []) {
    const re = compileCaseInsensitiveRegex(pat);
    if (!list.some((m) => re.test(m)) && !re.test(combined)) {
      failures.push(`Expected output to match /${pat}/i`);
    }
  }
  for (const pat of forbidPatterns || []) {
    const re = compileCaseInsensitiveRegex(pat);
    if (list.some((m) => re.test(m)) || re.test(combined)) {
      failures.push(`Output matched forbidden pattern /${pat}/i`);
    }
  }
  return failures;
}

function writeQuotaCache(pluginDataDir, quotaCache) {
  fs.mkdirSync(pluginDataDir, { recursive: true });
  const cachePayload =
    quotaCache &&
    typeof quotaCache === "object" &&
    typeof quotaCache.fetchedAt === "number" &&
    quotaCache.summary
      ? quotaCache
      : {
          fetchedAt: Date.now(),
          summary: quotaCache ?? DEFAULT_QUOTA_SUMMARY,
        };
  fs.writeFileSync(
    path.join(pluginDataDir, "fullstack-mvp-swarm-quota-cache.json"),
    JSON.stringify(cachePayload, null, 2),
    "utf8",
  );
}

function evalHookFixture(fixture, { hookScriptOverride } = {}) {
  const hook = fixture.hook;
  if (!VALID_HOOKS.has(hook)) {
    throw new Error(`Unsupported hook "${hook}"`);
  }

  const expected = fixture.expected || {};
  const expectedDecision = expected.decision || "allow";
  if (!VALID_DECISIONS.has(expectedDecision)) {
    throw new Error(`Unsupported expected.decision "${expectedDecision}"`);
  }

  const setup = fixture.setup || {};
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-eval-"));

  try {
    const workDir = path.join(tempDir, "work");
    const pluginDataDir = path.join(tempDir, "plugin-data");
    const transcriptPath = path.join(tempDir, "transcript.jsonl");
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(pluginDataDir, { recursive: true });

    const env = sanitizeEnv({ PLUGIN_DATA: pluginDataDir });

    if (hook === "swarm-guard") {
      writeQuotaCache(pluginDataDir, setup.quotaCache);
    }

    if (setup.gitInit) {
      initGitRepo(
        workDir,
        setup.gitBranch || "staging",
        setup.files,
        setup.gitModifiedFiles,
        env,
        {
          gitOriginUrl: setup.gitOriginUrl || "",
          gitStagedFiles: setup.gitStagedFiles || null,
        },
      );
    } else {
      writeFilesMap(workDir, setup.files);
      applyModifiedFiles(workDir, setup.gitModifiedFiles);
    }

    const hasTranscriptEntries =
      Array.isArray(setup.transcriptEntries) &&
      setup.transcriptEntries.length > 0;
    if (Array.isArray(setup.transcriptEntries) || hook === "stop-guard") {
      writeTranscriptFile(transcriptPath, setup.transcriptEntries || []);
    }

    let hookScriptPath = path.join(PLUGIN_DIR, "hooks", `${hook}.mjs`);
    if (hookScriptOverride) {
      hookScriptPath = hookScriptOverride;
    } else if (fixture.viaSymlink) {
      const symlinkPluginPath = path.join(tempDir, "symlink-plugin");
      fs.symlinkSync(PLUGIN_DIR, symlinkPluginPath, "dir");
      hookScriptPath = path.join(symlinkPluginPath, "hooks", `${hook}.mjs`);
    }

    const payload = structuredClone(fixture.payload || {});
    if (!("cwd" in payload)) {
      payload.cwd = workDir;
    }
    if (
      !("transcriptPath" in payload) &&
      (hasTranscriptEntries || hook === "stop-guard")
    ) {
      payload.transcriptPath = transcriptPath;
    }

    const stdoutRaw = execFileSync("node", [hookScriptPath], {
      cwd: workDir,
      env,
      input: JSON.stringify(payload),
      encoding: "utf8",
      timeout: 15000,
    });

    const trimmed = stdoutRaw.trim();
    const parsed = trimmed ? JSON.parse(trimmed) : {};
    const actualDecision = parsed.decision ?? "allow";

    const failures = [];
    if (actualDecision !== expectedDecision) {
      failures.push(
        `Expected decision "${expectedDecision}", got "${actualDecision}"`,
      );
    }
    failures.push(
      ...checkPatterns(
        [parsed.reason || "", trimmed],
        expected.matchPatterns,
        expected.forbidPatterns,
      ),
    );

    return {
      actualDecision,
      failures,
      details: parsed,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function classifyOutcome(expectedDecision, actualDecision, failures) {
  const expectedPositive = POSITIVE_DECISIONS.has(expectedDecision);
  const patternPass = failures.length === 0;

  if (expectedPositive) {
    if (actualDecision === expectedDecision && patternPass) {
      return { outcome: "tp", passed: true };
    }
    return { outcome: "fn", passed: false };
  }

  if (actualDecision === "allow") {
    if (patternPass) {
      return { outcome: "tn", passed: true };
    }
    return { outcome: "failed-negative", passed: false };
  }

  return { outcome: "fp", passed: false };
}

function runFixture(entry, options = {}) {
  const { suiteDir, fileName, data } = entry;
  const id = data.id || fileName.replace(/\.json$/, "");
  const layer = data.layer || (suiteDir === "transcripts" ? "L2" : "L1");
  const category = data.category || suiteDir;
  const rule = data.rule || "unspecified";
  const expectedDecision = data.expected?.decision || "allow";

  let evalResult;
  try {
    evalResult = evalHookFixture(data, options);
  } catch (err) {
    evalResult = {
      actualDecision: "error",
      failures: [`Exception during evaluation: ${err.message}`],
      details: { error: err.stack || err.message },
    };
  }

  const { outcome, passed } = classifyOutcome(
    expectedDecision,
    evalResult.actualDecision,
    evalResult.failures,
  );

  return {
    id,
    file: path.relative(REPO_ROOT, entry.filePath).replaceAll("\\", "/"),
    layer,
    category,
    rule,
    hook: data.hook || "unknown",
    description: data.description || "",
    expectedDecision,
    actualDecision: evalResult.actualDecision,
    outcome,
    passed,
    failures: evalResult.failures,
    details: evalResult.details,
  };
}

function mutantSource(hook) {
  const output = hook === "stop-guard" ? "{}" : '{"decision":"allow"}';
  return [
    "#!/usr/bin/env node",
    `// Mutant of ${hook}: hook disabled, always allows.`,
    'import { readFileSync } from "node:fs";',
    "try {",
    "  readFileSync(0);",
    "} catch {",
    "  // stdin may be closed; ignore.",
    "}",
    `console.log(${JSON.stringify(output)});`,
    "",
  ].join("\n");
}

function runMutationProof(fixtures) {
  const positiveByHook = new Map();
  for (const hook of VALID_HOOKS) positiveByHook.set(hook, []);
  for (const entry of fixtures) {
    const hook = entry.data.hook;
    const decision = entry.data.expected?.decision || "allow";
    if (!positiveByHook.has(hook) || !POSITIVE_DECISIONS.has(decision)) continue;
    positiveByHook.get(hook).push(entry);
  }

  const hooks = [];
  const mutantRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fm-mutant-"));
  try {
    for (const [hook, entries] of positiveByHook) {
      if (entries.length === 0) {
        hooks.push({ hook, total: 0, killed: 0, survivors: [], status: "UNKNOWN" });
        continue;
      }
      const mutantPluginDir = path.join(mutantRoot, hook);
      const hooksDir = path.join(mutantPluginDir, "hooks");
      fs.mkdirSync(hooksDir, { recursive: true });
      const mutantPath = path.join(hooksDir, `${hook}.mjs`);
      fs.writeFileSync(mutantPath, mutantSource(hook), "utf8");

      const survivors = [];
      let killed = 0;
      for (const entry of entries) {
        const res = runFixture(entry, { hookScriptOverride: mutantPath });
        if (res.passed) survivors.push(res.id);
        else killed += 1;
      }
      hooks.push({
        hook,
        total: entries.length,
        killed,
        survivors,
        status: survivors.length === 0 ? "PASS" : "FAIL",
      });
    }
  } finally {
    fs.rmSync(mutantRoot, { recursive: true, force: true });
  }

  const passed = hooks.every((h) => h.status !== "FAIL");
  return { passed, status: passed ? "PASS" : "FAIL", hooks };
}

function printMutationReport(proof) {
  process.stdout.write(`\n=== Mutation Proof: ${proof.status} ===\n`);
  for (const h of proof.hooks) {
    if (h.status === "UNKNOWN") {
      process.stdout.write(`- ${h.hook}: UNKNOWN (0 positive fixtures)\n`);
      continue;
    }
    const pctKilled = ((h.killed / h.total) * 100).toFixed(1);
    process.stdout.write(
      `- ${h.hook}: ${h.killed}/${h.total} mutants killed (${pctKilled}%) ${h.status}\n`,
    );
    for (const id of h.survivors) {
      process.stdout.write(`    SURVIVED: ${id} still passes with ${h.hook} disabled\n`);
    }
  }
}

function summarizeGroup(results) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let passed = 0;
  let failed = 0;

  for (const r of results) {
    if (r.outcome === "tp") tp += 1;
    else if (r.outcome === "fp") fp += 1;
    else if (r.outcome === "fn") fn += 1;
    else if (r.outcome === "tn") tn += 1;

    if (r.passed) passed += 1;
    else failed += 1;
  }

  const total = results.length;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const falsePositiveRate = fp + tn > 0 ? fp / (fp + tn) : 0;
  const passRate = total > 0 ? passed / total : 1;

  return {
    total,
    passed,
    failed,
    tp,
    fp,
    fn,
    tn,
    precision,
    recall,
    falsePositiveRate,
    passRate,
  };
}

function groupMetrics(results, keyFn) {
  const buckets = new Map();
  for (const r of results) {
    const key = keyFn(r);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }
  const out = {};
  for (const key of [...buckets.keys()].sort()) {
    out[key] = summarizeGroup(buckets.get(key));
  }
  return out;
}

function evaluateRegressionGate(overall, flags) {
  const reasons = [];
  if (overall.failed > 0) {
    reasons.push(`${overall.failed} fixture(s) failed`);
  }
  if (overall.fp > 0) {
    reasons.push(`false positives > 0 (${overall.fp})`);
  }

  if (flags.updateBaseline) {
    return {
      status: reasons.length === 0 ? "UPDATED" : "FAIL",
      passed: reasons.length === 0,
      hasBaseline: fs.existsSync(BASELINE_PATH),
      reasons,
      baseline: null,
    };
  }

  if (!fs.existsSync(BASELINE_PATH)) {
    return {
      status: reasons.length === 0 ? "PASS_NO_BASELINE" : "FAIL",
      passed: reasons.length === 0,
      hasBaseline: false,
      reasons,
      baseline: null,
    };
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  if (
    typeof baseline.recall === "number" &&
    overall.recall + 1e-12 < baseline.recall
  ) {
    reasons.push(
      `recall regressed (${(overall.recall * 100).toFixed(1)}% < ${(baseline.recall * 100).toFixed(1)}%)`,
    );
  }
  if (
    typeof baseline.precision === "number" &&
    overall.precision + 1e-12 < baseline.precision
  ) {
    reasons.push(
      `precision regressed (${(overall.precision * 100).toFixed(1)}% < ${(baseline.precision * 100).toFixed(1)}%)`,
    );
  }
  if (typeof baseline.total === "number" && overall.total < baseline.total) {
    reasons.push(`fixture count shrank (${overall.total} < ${baseline.total})`);
  }

  return {
    status: reasons.length === 0 ? "PASS" : "FAIL",
    passed: reasons.length === 0,
    hasBaseline: true,
    reasons,
    baseline,
  };
}

function pct(val) {
  return `${(val * 100).toFixed(1)}%`;
}

function printTextReport(report, flags) {
  const { overall, byLayer, byCategory, byRule, results, gate } = report;

  if (flags.verbose) {
    process.stdout.write("=== Fixture Results ===\n");
    for (const r of results) {
      const tag = r.passed ? "PASS" : "FAIL";
      process.stdout.write(
        `[${tag}] ${r.layer} | ${r.category} | ${r.rule} | ${r.id} (expected=${r.expectedDecision}, actual=${r.actualDecision}, ${r.outcome.toUpperCase()})\n`,
      );
      if (!r.passed) {
        for (const f of r.failures) {
          process.stdout.write(`       -> ${f}\n`);
        }
      }
    }
    process.stdout.write("\n");
  } else {
    const failedCases = results.filter((r) => !r.passed);
    if (failedCases.length > 0) {
      process.stdout.write("=== Failed Fixtures ===\n");
      for (const r of failedCases) {
        process.stdout.write(
          `[FAIL] ${r.category}/${r.id}: ${r.failures.join("; ")}\n`,
        );
      }
      process.stdout.write("\n");
    }
  }

  process.stdout.write("=== Overall Summary ===\n");
  process.stdout.write(
    `Total: ${overall.total} | Passed: ${overall.passed} | Failed: ${overall.failed} | Pass Rate: ${pct(overall.passRate)}\n`,
  );
  process.stdout.write(
    `Confusion Matrix: TP=${overall.tp} FP=${overall.fp} FN=${overall.fn} TN=${overall.tn}\n`,
  );
  process.stdout.write(
    `Precision: ${pct(overall.precision)} | Recall: ${pct(overall.recall)} | False Positive Rate: ${pct(overall.falsePositiveRate)}\n\n`,
  );

  process.stdout.write("=== By Layer ===\n");
  for (const [layer, m] of Object.entries(byLayer)) {
    process.stdout.write(
      `- ${layer}: ${m.passed}/${m.total} (${pct(m.passRate)}) | TP=${m.tp} FP=${m.fp} FN=${m.fn} TN=${m.tn} | P=${pct(m.precision)} R=${pct(m.recall)}\n`,
    );
  }
  process.stdout.write("\n");

  process.stdout.write("=== By Category ===\n");
  for (const [cat, m] of Object.entries(byCategory)) {
    process.stdout.write(
      `- ${cat}: ${m.passed}/${m.total} (${pct(m.passRate)}) | TP=${m.tp} FP=${m.fp} FN=${m.fn} TN=${m.tn} | P=${pct(m.precision)} R=${pct(m.recall)}\n`,
    );
  }
  process.stdout.write("\n");

  process.stdout.write("=== By Rule ===\n");
  for (const [rule, m] of Object.entries(byRule)) {
    process.stdout.write(
      `- ${rule}: ${m.passed}/${m.total} (${pct(m.passRate)}) | TP=${m.tp} FP=${m.fp} FN=${m.fn} TN=${m.tn}\n`,
    );
  }
  process.stdout.write("\n");

  process.stdout.write(`=== Regression Gate: ${gate.status} ===\n`);
  if (gate.reasons.length > 0) {
    for (const reason of gate.reasons) {
      process.stdout.write(`- ${reason}\n`);
    }
  } else if (gate.hasBaseline && gate.baseline) {
    process.stdout.write(
      `Compared against evals/baseline.json (total=${gate.baseline.total}, precision=${pct(gate.baseline.precision)}, recall=${pct(gate.baseline.recall)}, fp=${gate.baseline.fp})\n`,
    );
  }
}

function main() {
  const flags = parseCliArgs(process.argv.slice(2));
  const fixtures = discoverFixtures();
  const results = fixtures.map(runFixture);
  const overall = summarizeGroup(results);
  const byLayer = groupMetrics(results, (r) => r.layer);
  const byCategory = groupMetrics(results, (r) => r.category);
  const byRule = groupMetrics(results, (r) => r.rule);

  const gate = evaluateRegressionGate(overall, flags);
  const mutationProof = flags.verifyMutation ? runMutationProof(fixtures) : null;

  if (flags.updateBaseline && gate.passed) {
    const baselinePayload = {
      updatedAt: new Date().toISOString(),
      ...overall,
      byLayer,
      byCategory,
      byRule,
    };
    fs.writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify(baselinePayload, null, 2)}\n`,
      "utf8",
    );
  }

  const report = {
    overall,
    byLayer,
    byCategory,
    byRule,
    regressionGate: {
      status: gate.status,
      passed: gate.passed,
      hasBaseline: gate.hasBaseline,
      reasons: gate.reasons,
    },
    ...(mutationProof ? { mutationProof } : {}),
    results: results.map(({ details, ...rest }) =>
      flags.verbose ? { ...rest, details } : rest,
    ),
  };

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    printTextReport({ ...report, gate }, flags);
    if (mutationProof) printMutationReport(mutationProof);
  }

  process.exit(gate.passed && (!mutationProof || mutationProof.passed) ? 0 : 1);
}

main();
