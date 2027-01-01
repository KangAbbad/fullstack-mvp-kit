import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  THRESHOLD_MAX,
  analyzeShadowEntries,
  applyNoisyThresholdAutoTune,
  readJudgmentTuning,
  resolveEffectiveThreshold,
} from "../scripts/jev-shadow-analytics.mjs";

const CHECK_UPDATE = resolve(import.meta.dirname, "../hooks/check-update.mjs");
const ANALYTICS_CLI = resolve(
  import.meta.dirname,
  "../scripts/jev-shadow-analytics.mjs",
);

describe("scripts/jev-shadow-analytics.mjs", () => {
  it("computes per-rubric stats and raises noisy thresholds upward-only with 24h cooldown", () => {
    const dir = mkdtempSync(join(tmpdir(), "fmk-jev-tune-"));
    try {
      const rubrics = [
        { id: "r-noisy", ruleId: "rule-a", threshold: 0.65 },
        { id: "r-ready", ruleId: "rule-b", threshold: 0.65 },
        { id: "r-unknown", ruleId: "rule-c", threshold: 0.65 },
      ];
      const lines = [];
      // 10 valid samples for r-noisy: 6 fail (0.80), 4 pass (0.20) -> 60% trigger rate
      for (let i = 0; i < 6; i += 1) {
        lines.push({ rubricId: "r-noisy", ruleId: "rule-a", status: "FAIL", score: 0.8, latencyMs: 250 });
      }
      for (let i = 0; i < 4; i += 1) {
        lines.push({ rubricId: "r-noisy", ruleId: "rule-a", status: "PASS", score: 0.2, latencyMs: 200 });
      }
      // 1 legacy null entry
      lines.push({ rubricId: "r-noisy", ruleId: "rule-a", status: "PASS", score: null, latencyMs: 200 });

      // 25 valid passing samples for r-ready -> ready_for_calibration
      for (let i = 0; i < 25; i += 1) {
        lines.push({ rubricId: "r-ready", ruleId: "rule-b", status: "PASS", score: 0.12, latencyMs: 180 });
      }

      // 10 unknown samples for r-unknown -> high_unknown_rate
      for (let i = 0; i < 10; i += 1) {
        lines.push({ rubricId: "r-unknown", ruleId: "rule-c", status: "UNKNOWN", score: null, latencyMs: 10 });
      }

      appendFileSync(
        join(dir, "judgment-shadow.jsonl"),
        lines.map((l) => `${JSON.stringify(l)}\n`).join(""),
        "utf8",
      );

      const baseNow = 1_800_000_000_000;
      const first = applyNoisyThresholdAutoTune({ dataDir: dir, rubrics, now: baseNow });
      assert.equal(first.report.noisyCount, 1);
      assert.equal(first.report.readyCount, 1);
      assert.equal(first.report.highUnknownCount, 1);
      assert.equal(first.adjustments.length, 1);
      assert.equal(first.adjustments[0].rubricId, "r-noisy");
      assert.equal(first.adjustments[0].from, 0.65);
      assert.equal(first.adjustments[0].to, 0.7);

      const saved = readJudgmentTuning(dir);
      assert.equal(saved.overrides["r-noisy"].threshold, 0.7);
      assert.equal(resolveEffectiveThreshold(rubrics[0], saved), 0.7);
      // Upward-only invariant: never lower a higher repo base threshold
      assert.equal(
        resolveEffectiveThreshold({ id: "r-noisy", threshold: 0.85 }, saved),
        0.85,
      );
      assert.ok(THRESHOLD_MAX <= 0.95);

      // Inside 24h cooldown -> no second bump
      const second = applyNoisyThresholdAutoTune({
        dataDir: dir,
        rubrics,
        now: baseNow + 3_600_000,
      });
      assert.equal(second.adjustments.length, 0);

      // After 24h cooldown -> bumps +0.05 again (0.70 -> 0.75)
      const third = applyNoisyThresholdAutoTune({
        dataDir: dir,
        rubrics,
        now: baseNow + 86_400_000 + 1000,
      });
      assert.equal(third.adjustments.length, 1);
      assert.equal(third.adjustments[0].from, 0.7);
      assert.equal(third.adjustments[0].to, 0.75);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles empty entries gracefully and runs CLI through a symlink", () => {
    const empty = analyzeShadowEntries([], { rubrics: [{ id: "r1", threshold: 0.65 }] });
    assert.equal(empty.totalEntries, 0);
    assert.equal(empty.noisyCount, 0);

    const dir = mkdtempSync(join(tmpdir(), "fmk-jev-cli-"));
    try {
      const link = join(dir, "jev-shadow-analytics.mjs");
      symlinkSync(ANALYTICS_CLI, link);
      const out = execFileSync(
        process.execPath,
        [link, "--data-dir", dir, "--json"],
        { encoding: "utf8" },
      );
      const parsed = JSON.parse(out);
      assert.equal(parsed.report.totalEntries, 0);
      assert.deepEqual(parsed.adjustments, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("emits local Jev auto-tuning notice in SessionStart check-update.mjs even with remote check disabled", () => {
    const dir = mkdtempSync(join(tmpdir(), "fmk-jev-session-"));
    try {
      const lines = [];
      for (let i = 0; i < 10; i += 1) {
        lines.push({
          rubricId: "judgment-internal-copy-leak",
          ruleId: "copy-natural-style-and-product-copy",
          status: "FAIL",
          score: 0.85,
          latencyMs: 250,
        });
      }
      appendFileSync(
        join(dir, "judgment-shadow.jsonl"),
        lines.map((l) => `${JSON.stringify(l)}\n`).join(""),
        "utf8",
      );

      const out = execFileSync(process.execPath, [CHECK_UPDATE], {
        env: {
          ...process.env,
          CI: "",
          PLUGIN_DATA: dir,
          FULLSTACK_MVP_NO_UPDATE_CHECK: "1",
          FULLSTACK_MVP_NO_SETUP_REMINDER: "1",
        },
        encoding: "utf8",
      });
      const parsed = JSON.parse(out.trim());
      assert.equal(parsed.injectSteps.length, 1);
      assert.match(
        parsed.injectSteps[0].systemMessage.systemMessage,
        /Auto-raised noisy Jev threshold.*judgment-internal-copy-leak: 0\.65 -> 0\.70/,
      );
      const tuningRaw = JSON.parse(readFileSync(join(dir, "judgment-tuning.json"), "utf8"));
      assert.equal(tuningRaw.overrides["judgment-internal-copy-leak"].threshold, 0.7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
