import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  evaluateSwarmCall,
  extractFlagshipTokensFromGuide,
} from "../hooks/swarm-guard.mjs";

const MIXED_QUOTA = {
  ok: true,
  pools: [
    {
      key: "gemini",
      name: "Gemini Models",
      weeklyPct: 43,
      fiveHourPct: 72,
      fiveHourDisabled: false,
      available: true,
    },
    {
      key: "claude_gpt",
      name: "Claude and GPT models",
      weeklyPct: 0,
      fiveHourPct: 0,
      fiveHourDisabled: true,
      available: false,
    },
  ],
};

const ALL_HEALTHY_QUOTA = {
  ok: true,
  pools: [
    {
      key: "gemini",
      name: "Gemini Models",
      weeklyPct: 80,
      fiveHourPct: 90,
      fiveHourDisabled: false,
      available: true,
    },
    {
      key: "claude_gpt",
      name: "Claude and GPT models",
      weeklyPct: 75,
      fiveHourPct: 85,
      fiveHourDisabled: false,
      available: true,
    },
  ],
};

const MOCK_GUIDE = `
# Model Guide

-   **Gemini 4 Neon ("Neon")**: Google Antigravity's flagship Gemini reasoning
    model with multi-level thinking.
-   **Gemini 4 Carbon ("Carbon")**: Frontier Gemini model included on paid
    plans.
-   **Gemini 5 Xenon ("Xenon")**: Frontier reasoning model for future waves.
-   **Gemini 4 Hydrogen ("Hydrogen")**: Gemini model available on all plans.
-   **Orchestrator**: Pairs a planner model (such as Gemini 4 Neon or Gemini 4
    Carbon) with a faster executor model (such as Gemini 4 Hydrogen).
`;

function withTempGuide(content, fn) {
  const dir = mkdtempSync(join(tmpdir(), "swarm-guard-guide-"));
  const guidePath = join(dir, "SKILL.md");
  writeFileSync(guidePath, content, "utf8");
  try {
    fn(guidePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("hooks/swarm-guard.mjs", () => {
  it("denies swarm_wait unconditionally", () => {
    const res = evaluateSwarmCall("swarm_wait", { since: 0 });
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /swarm_wait/i);
  });

  it("denies swarm add when explicit model is missing", () => {
    const res = evaluateSwarmCall("swarm", { action: "add", name: "monitor" });
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /explicit `model`/i);
  });

  it("extracts flagship, frontier, and planner header tokens dynamically without executor leaks", () => {
    const tokens = extractFlagshipTokensFromGuide(MOCK_GUIDE);
    assert.ok(tokens.includes("neon"));
    assert.ok(tokens.includes("carbon"));
    assert.ok(tokens.includes("xenon"));
    assert.ok(tokens.includes("orchestrator"));
    assert.ok(!tokens.includes("hydrogen"));
    assert.ok(!tokens.includes("gemini"));
  });

  it("denies heavy and dynamic Tier 1 models for monitor workers and allows Tier 3 Low/Medium", () => {
    withTempGuide(MOCK_GUIDE, (guidePath) => {
      const highRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "monitor", model: "gemini-4-hydrogen-high" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(highRes.decision, "deny");
      assert.match(highRes.reason, /Tier 3 Low\/Medium/);

      const displayHighRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "monitor", model: "Gemini Helium (High)" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(displayHighRes.decision, "deny");
      assert.match(displayHighRes.reason, /Tier 3 Low\/Medium/);

      const carbonRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "monitor", model: "gemini-4-carbon-medium" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(carbonRes.decision, "deny");
      assert.match(carbonRes.reason, /Tier 3 Low\/Medium/);

      const futureRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "monitor", model: "gemini-5-xenon-low" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(futureRes.decision, "deny");

      const tier1Res = evaluateSwarmCall(
        "swarm",
        { action: "model", name: "monitor-1", model: "claude-opus-5-5" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(tier1Res.decision, "deny");

      const lowRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "monitor", model: "gemini-4-hydrogen-low" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(lowRes.decision, "allow");
    });
  });

  it("denies spawning or switching to an exhausted pool", () => {
    const res = evaluateSwarmCall(
      "swarm",
      { action: "add", name: "worker-1", model: "claude-sonnet-5-5" },
      { quotaSummary: MIXED_QUOTA, extraFlagshipTokens: [] },
    );
    assert.equal(res.decision, "deny");
    assert.match(res.reason, /Claude and GPT models/);
  });

  it("triggers force_ask for dynamic and generic Tier 1 flagship models when pool is available", () => {
    withTempGuide(MOCK_GUIDE, (guidePath) => {
      const resCarbon = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "arch", model: "gemini-4-carbon-medium" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(resCarbon.decision, "force_ask");
      assert.match(resCarbon.reason, /Strict Tier 1 Policy/);

      const resXenon = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "arch", model: "gemini-5-xenon-low" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(resXenon.decision, "force_ask");

      const resNeon = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "arch", model: "gemini-4-neon-medium" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(resNeon.decision, "force_ask");

      const resClaude = evaluateSwarmCall(
        "swarm",
        { action: "model", name: "arch", model: "claude-opus-5-5" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(resClaude.decision, "force_ask");

      const resOrch = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "arch", model: "gemini-pro-orchestrator" },
        { quotaSummary: ALL_HEALTHY_QUOTA, guidePath },
      );
      assert.equal(resOrch.decision, "force_ask");
    });
  });

  it("still catches generic flagship models when guidePath is missing", () => {
    const missingGuide = join(tmpdir(), "non-existent-guide-skill-md");
    const opusRes = evaluateSwarmCall(
      "swarm",
      { action: "add", name: "arch", model: "claude-opus-5-5" },
      { quotaSummary: ALL_HEALTHY_QUOTA, guidePath: missingGuide },
    );
    assert.equal(opusRes.decision, "force_ask");

    const orchRes = evaluateSwarmCall(
      "swarm",
      { action: "add", name: "arch", model: "gemini-pro-orchestrator" },
      { quotaSummary: ALL_HEALTHY_QUOTA, guidePath: missingGuide },
    );
    assert.equal(orchRes.decision, "force_ask");

    const unknownRes = evaluateSwarmCall(
      "swarm",
      { action: "add", name: "worker", model: "custom-model-medium" },
      { quotaSummary: ALL_HEALTHY_QUOTA, guidePath: missingGuide },
    );
    assert.equal(unknownRes.decision, "allow");
  });

  it("allows Tier 2 and Tier 3 models on an available pool", () => {
    withTempGuide(MOCK_GUIDE, (guidePath) => {
      const res = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "worker", model: "gemini-4-hydrogen-medium" },
        { quotaSummary: MIXED_QUOTA, guidePath },
      );
      assert.equal(res.decision, "allow");
    });
  });

  it("fails open to allow for Tier 2/3 models when quotaSummary is unavailable", () => {
    withTempGuide(MOCK_GUIDE, (guidePath) => {
      const res = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "worker", model: "gemini-4-hydrogen-low" },
        {
          quotaSummary: { ok: false, error: "agy not found" },
          guidePath,
        },
      );
      assert.equal(res.decision, "allow");
    });
  });
});
