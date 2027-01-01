import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  applyJudgmentEscalation,
  evaluateRubricWithJev,
  redactSecrets,
  resolveJudgment,
} from "../scripts/eval-judgment.mjs";

const rubric = { id: "r1", instructions: "Is it bad?", threshold: 0.65, escalateTo: "force_ask" };
const base = { rubric, state: "hello", apiKey: "test-key-not-real", endpoint: "https://example.test/v1/systemone", model: "jev-latest" };
const okResponse = (body, status = 200) => ({ status, ok: status === 200, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });

describe("redactSecrets", () => {
  const cases = {
    gho: "token gho_" + "a1B2c3D4e5F6g7H8i9J0k1L2",
    ghp: "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2",
    ghs: "ghs_" + "a1B2c3D4e5F6g7H8i9J0k1L2",
    sk: "sk-" + "abcdEFGH1234ijklMNOP5678",
    ts: "ts_" + "abcdEFGH1234ijklMNOP5678",
    sb: "sb_secret_" + "abcdEFGH1234ijkl",
    jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
    bearer: "Authorization: Bearer abc123DEF456ghi789",
    apiKey: "API_KEY=supersecretvalue1",
    tokenEnv: "TOKEN=hunter2hunter2",
    secretEnv: "CLIENT_SECRET=xyz987xyz",
    password: "PASSWORD=p@ssw0rd!",
    pem: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1234\nabcd\n-----END RSA PRIVATE KEY-----",
  };
  for (const [name, secret] of Object.entries(cases)) {
    it(`redacts ${name}`, () => {
      const out = redactSecrets(`before ${secret} after`);
      assert.match(out, /\[REDACTED\]/);
      assert.ok(!out.includes(secret), out);
      assert.ok(!/a1B2c3D4e5F6|abcdEFGH1234|hunter2|supersecretvalue1|MIIEowIB|abc123DEF456|SflKxw|xyz987|p@ssw0rd/.test(out), out);
      assert.match(out, /^before /);
    });
  }
  it("leaves normal text untouched", () => {
    const text = "The task-list skill uses sk-learn style naming, tokens are counted; ts_ is a prefix. exit_code 0.";
    assert.equal(redactSecrets(text), text);
  });
  it("is safe for non-strings", () => {
    assert.equal(redactSecrets(undefined), "");
    assert.match(redactSecrets({ a: "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2" }), /\[REDACTED\]/);
  });
});

describe("applyJudgmentEscalation", () => {
  const verdicts = [
    { status: "PASS" },
    { status: "UNKNOWN" },
    { status: "FAIL", escalateTo: "force_ask" },
    { status: "FAIL", escalateTo: "continue" },
    undefined,
  ];
  for (const d of ["deny", "force_ask", "continue"]) {
    it(`never changes ${d}`, () => {
      for (const v of verdicts) assert.equal(applyJudgmentEscalation(d, v), d);
    });
  }
  it("escalates allow only on FAIL", () => {
    assert.equal(applyJudgmentEscalation("allow", { status: "FAIL", escalateTo: "force_ask" }), "force_ask");
    assert.equal(applyJudgmentEscalation("allow", { status: "FAIL", escalateTo: "continue" }), "continue");
    assert.equal(applyJudgmentEscalation("allow", { status: "PASS" }), "allow");
    assert.equal(applyJudgmentEscalation("allow", { status: "UNKNOWN" }), "allow");
    assert.equal(applyJudgmentEscalation("allow", { status: "FAIL", escalateTo: "deny" }), "allow");
  });
  it("resolveJudgment preserves UNKNOWN status", () => {
    assert.deepEqual(resolveJudgment("allow", { status: "UNKNOWN" }), { decision: "allow", judgmentStatus: "UNKNOWN" });
  });
});

describe("evaluateRubricWithJev", () => {
  it("returns UNKNOWN on missing key without calling fetch", async () => {
    let called = false;
    const r = await evaluateRubricWithJev({ ...base, apiKey: undefined, fetchImpl: async () => { called = true; } });
    assert.equal(r.status, "UNKNOWN");
    assert.equal(r.probability, null);
    assert.equal(r.usage, null);
    assert.equal(called, false);
  });
  it("returns UNKNOWN on HTTP 500", async () => {
    const r = await evaluateRubricWithJev({ ...base, fetchImpl: async () => okResponse({}, 500) });
    assert.equal(r.status, "UNKNOWN");
    assert.match(r.reason, /500/);
  });
  it("returns UNKNOWN on timeout", async () => {
    const fetchImpl = (_url, { signal }) => new Promise((_res, rej) => signal.addEventListener("abort", () => rej(signal.reason)));
    const r = await evaluateRubricWithJev({ ...base, fetchImpl, timeoutMs: 20 });
    assert.equal(r.status, "UNKNOWN");
    assert.equal(r.reason, "timeout");
  });
  it("returns UNKNOWN on network error", async () => {
    const r = await evaluateRubricWithJev({ ...base, fetchImpl: async () => { throw new TypeError("boom"); } });
    assert.equal(r.status, "UNKNOWN");
  });
  it("returns UNKNOWN on malformed JSON", async () => {
    const r = await evaluateRubricWithJev({ ...base, fetchImpl: async () => okResponse("{not json") });
    assert.equal(r.status, "UNKNOWN");
    assert.match(r.reason, /malformed/);
  });
  it("returns UNKNOWN on missing or out-of-range noul", async () => {
    for (const body of [{}, { answers: { r1: { noul: "0.9" } } }, { answers: { r1: { noul: 1.5 } } }, { answers: { r1: { noul: -0.1 } } }]) {
      const r = await evaluateRubricWithJev({ ...base, fetchImpl: async () => okResponse(body) });
      assert.equal(r.status, "UNKNOWN");
    }
  });
  it("parses FAIL at/above threshold", async () => {
    const usage = { input_tokens: 10, output_tokens: 2 };
    const r = await evaluateRubricWithJev({ ...base, fetchImpl: async () => okResponse({ model: "jev-x", answers: { r1: { noul: 0.9 } }, usage }) });
    assert.equal(r.status, "FAIL");
    assert.equal(r.probability, 0.9);
    assert.equal(r.triggered, true);
    assert.equal(r.escalateTo, "force_ask");
    assert.equal(r.model, "jev-x");
    assert.deepEqual(r.usage, usage);
    const edge = await evaluateRubricWithJev({ ...base, fetchImpl: async () => okResponse({ answers: { r1: { noul: 0.65 } } }) });
    assert.equal(edge.status, "FAIL");
  });
  it("parses PASS below threshold", async () => {
    const r = await evaluateRubricWithJev({ ...base, fetchImpl: async () => okResponse({ answers: { r1: { noul: 0.1 } } }) });
    assert.equal(r.status, "PASS");
    assert.equal(r.triggered, false);
    assert.equal(r.escalateTo, null);
  });
  it("redacts secrets before calling fetchImpl and sends correct request", async () => {
    let seen;
    const secret = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2";
    await evaluateRubricWithJev({
      ...base,
      state: `leaked ${secret} and API_KEY=topsecret99`,
      fetchImpl: async (url, init) => { seen = { url, init }; return okResponse({ answers: { r1: { noul: 0.0 } } }); },
    });
    assert.equal(seen.url, base.endpoint);
    assert.equal(seen.init.method, "POST");
    assert.equal(seen.init.headers.Authorization, `Bearer ${base.apiKey}`);
    assert.ok(seen.init.signal instanceof AbortSignal);
    const body = JSON.parse(seen.init.body);
    assert.equal(body.model, "jev-latest");
    assert.ok(!body.state.includes(secret) && !body.state.includes("topsecret99"));
    assert.match(body.state, /\[REDACTED\]/);
    assert.deepEqual(body.questions, { r1: { type: "noul", instructions: "Is it bad?" } });
  });

  it("runs CLI main() when invoked through a symlink path", () => {
    const dir = mkdtempSync(join(tmpdir(), "fmk-jev-sym-"));
    try {
      const target = resolve(import.meta.dirname, "../scripts/eval-judgment.mjs");
      const link = join(dir, "eval-judgment.mjs");
      symlinkSync(target, link);
      const out = execFileSync(process.execPath, [link, "--offline", "--json"], {
        encoding: "utf8",
      });
      const parsed = JSON.parse(out);
      assert.equal(parsed.summary.offline, true);
      assert.ok(Array.isArray(parsed.results));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
