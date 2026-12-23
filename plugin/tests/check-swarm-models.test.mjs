import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  extractModelFamilies,
  parseModelsMarkdown,
  resolveSwarmModels,
} from "../scripts/check-swarm-models.mjs";
import { evaluateSwarmCall } from "../hooks/swarm-guard.mjs";

const MOCK_MODELS_MD = `
# Choose a model

## Reasoning model

| Model | Free & Google AI Plus | Google AI Pro | Google AI Ultra | Enterprise |
| --- | --- | --- | --- | --- |
| [Gemini Neon](/blog/neon) | ❌ | ✅ | ✅ | ✅ |
| [Gemini Carbon](/blog/carbon) | ❌ | ✅ | ✅ | ✅ |
| [Gemini Helium](/blog/helium) | ✅ | ✅ | ✅ | ✅ |
| [Gemini Hydrogen](/blog/hydrogen) | ✅ | ✅ | ✅ | ✅ |
| [Gemini Argon](/blog/argon) | ❌ | ❌ | ❌ | ✅ |
| Claude Sonnet 5.5 (thinking) | ❌ | ✅ | ✅ | ✅ |
| Claude Opus 5.5 (thinking) | ❌ | ✅ | ✅ | ✅ |

## Orchestrator

| Role | Responsibilities | Supported models |
| --- | --- | --- |
| **Orchestrator Model** (planner) | Plans and reviews | [**Gemini Neon**](#gemini-neon) (default), [**Gemini Carbon**](/blog/carbon), [**Gemini Argon**](/blog/argon) _(Enterprise only)_, **Claude Opus 5.5** |
| **Executor Model** | Edits and tests | [**Gemini Helium**](#gemini-helium) (default), [**Gemini Hydrogen**](/blog/hydrogen) _(fallback when Gemini Helium isn't available)_, [**Gemini Neon**](#gemini-neon), **Claude Sonnet 5.5** |
`;

const MOCK_RELEASES = {
  contentHash: "sha256:abc123",
  latest: {
    models: {
      version: "gemini-helium",
      date: "2026-12-18",
    },
  },
};

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "check-swarm-models-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeMockFetch({ releases = MOCK_RELEASES, markdown = MOCK_MODELS_MD } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith("releases.json")) {
      return {
        ok: true,
        status: 200,
        json: async () => releases,
      };
    }
    if (url.endsWith("models.md")) {
      return {
        ok: true,
        status: 200,
        text: async () => markdown,
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { fetchImpl, calls };
}

describe("scripts/check-swarm-models.mjs", () => {
  it("normalizes live model IDs into unique families without effort suffixes", () => {
    const families = extractModelFamilies([
      "gemini-helium-low",
      "gemini-helium-high",
      "gemini-4-hydrogen-medium",
      "Gemini Helium (Medium)",
      "gemini-4-neon-xhigh",
    ]);
    assert.deepEqual(families, [
      "gemini helium",
      "gemini-4-hydrogen",
      "gemini-4-neon",
      "gemini-helium",
    ]);
  });

  it("parses planner flagship tokens and default/fallback executors without leaks", () => {
    const parsed = parseModelsMarkdown(MOCK_MODELS_MD);
    assert.equal(parsed.defaultExecutor, "Gemini Helium");
    assert.ok(parsed.fallbackExecutors.includes("Gemini Hydrogen"));
    assert.ok(parsed.flagshipTokens.includes("neon"));
    assert.ok(parsed.flagshipTokens.includes("carbon"));
    assert.ok(parsed.flagshipTokens.includes("argon"));
    assert.ok(parsed.flagshipTokens.includes("opus"));
    assert.ok(!parsed.flagshipTokens.includes("helium"));
    assert.ok(!parsed.flagshipTokens.includes("hydrogen"));
    assert.ok(!parsed.flagshipTokens.includes("sonnet"));
  });

  it("populates cache on miss and serves subsequent calls with zero network requests", async () => {
    await withTempDir(async (dir) => {
      const cacheFile = join(dir, "models-cache.json");
      const { fetchImpl, calls } = makeMockFetch();
      const t0 = 1_700_000_000_000;

      const first = await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low", "gemini-4-hydrogen-low"],
        fetchImpl,
        now: t0,
      });
      assert.equal(first.cacheStatus, "refreshed");
      assert.equal(first.defaultExecutor, "Gemini Helium");
      assert.equal(calls.length, 2);

      const second = await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-high", "gemini-4-hydrogen-high"],
        fetchImpl,
        now: t0 + 60_000,
      });
      assert.equal(second.cacheStatus, "cache_hit");
      assert.equal(second.source, "local_cache");
      assert.equal(calls.length, 2);
    });
  });

  it("revalidates via releases.json hash on TTL expiry without re-downloading models.md", async () => {
    await withTempDir(async (dir) => {
      const cacheFile = join(dir, "models-cache.json");
      const { fetchImpl, calls } = makeMockFetch();
      const t0 = 1_700_000_000_000;

      await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low"],
        fetchImpl,
        now: t0,
      });
      assert.equal(calls.length, 2);

      const expired = await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low"],
        ttlMs: 1000,
        fetchImpl,
        now: t0 + 5000,
      });
      assert.equal(expired.cacheStatus, "revalidated_hash_match");
      assert.equal(calls.length, 3);
      assert.ok(calls[2].endsWith("releases.json"));
    });
  });

  it("invalidates cache immediately when a new live model family appears", async () => {
    await withTempDir(async (dir) => {
      const cacheFile = join(dir, "models-cache.json");
      const updatedReleases = {
        contentHash: "sha256:def456",
        latest: { models: { version: "gemini-lithium", date: "2027-01-05" } },
      };
      const updatedMd = MOCK_MODELS_MD.replace(
        "[**Gemini Helium**](#gemini-helium) (default)",
        "[**Gemini Lithium**](#gemini-lithium) (default), [**Gemini Helium**](#gemini-helium) (fallback)",
      );
      const t0 = 1_700_000_000_000;

      const firstMock = makeMockFetch();
      await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low"],
        fetchImpl: firstMock.fetchImpl,
        now: t0,
      });

      const secondMock = makeMockFetch({
        releases: updatedReleases,
        markdown: updatedMd,
      });
      const refreshed = await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low", "gemini-lithium-low"],
        fetchImpl: secondMock.fetchImpl,
        now: t0 + 1000,
      });
      assert.equal(refreshed.cacheStatus, "refreshed");
      assert.equal(refreshed.defaultExecutor, "Gemini Lithium");
      assert.equal(secondMock.calls.length, 2);
    });
  });

  it("falls back to stale cache and then local guide when offline", async () => {
    await withTempDir(async (dir) => {
      const cacheFile = join(dir, "models-cache.json");
      const guidePath = join(dir, "SKILL.md");
      writeFileSync(
        guidePath,
        "- **Gemini 4 Xenon (\"Xenon\")**: Flagship reasoning model.\n",
        "utf8",
      );
      const failingFetch = async () => {
        throw new Error("network down");
      };

      const noCache = await resolveSwarmModels({
        cacheFile,
        guidePath,
        fetchImpl: failingFetch,
      });
      assert.equal(noCache.cacheStatus, "offline_guide_fallback");
      assert.ok(noCache.flagshipTokens.includes("xenon"));

      const mock = makeMockFetch();
      const t0 = 1_700_000_000_000;
      await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low"],
        fetchImpl: mock.fetchImpl,
        now: t0,
      });

      const stale = await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low", "gemini-new-low"],
        fetchImpl: failingFetch,
        now: t0 + 1000,
      });
      assert.equal(stale.cacheStatus, "stale_cache_fallback");
      assert.equal(stale.defaultExecutor, "Gemini Helium");
    });
  });

  it("feeds cached planner tokens into swarm-guard evaluateSwarmCall", async () => {
    await withTempDir(async (dir) => {
      const cacheFile = join(dir, "models-cache.json");
      const { fetchImpl } = makeMockFetch();
      await resolveSwarmModels({
        cacheFile,
        liveModels: ["gemini-helium-low", "gemini-4-argon-medium"],
        fetchImpl,
      });

      const argonRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "arch", model: "gemini-4-argon-medium" },
        { modelCacheFile: cacheFile },
      );
      assert.equal(argonRes.decision, "force_ask");

      const heliumRes = evaluateSwarmCall(
        "swarm",
        { action: "add", name: "worker", model: "gemini-helium-high" },
        { modelCacheFile: cacheFile },
      );
      assert.equal(heliumRes.decision, "allow");
    });
  });
});
