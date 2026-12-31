# 0004: Strangler-Ratchet, Sealed Verifier, and Jev Shadow Evaluator

- **Status:** Accepted
- **Date:** 2026-12-31
- **Refs:** #324

## Context

Changes to agent discipline repeatedly defaulted to appending prose to Markdown rule files (`plugin/rules/*.md` and `plugin/skills/*/SKILL.md`). Empirical evidence across long-horizon coding benchmarks shows that standing prose policies decay within a session and lose to conflicting context when not backed by deterministic execution gates. At the same time, two common alternatives fail in practice:

- Unbounded phased migrations forget remaining gaps across waves.
- Big-bang rewrites risk weakening tests, dropping assertions, or reporting clean passes without proof that checks actually catch violations.

Users also prefer minimal confirmation interruptions during routine work, so locking tests and policies solely behind `force_ask` popups creates unnecessary friction.

## Decision

Adopt an Enforcement-First Control Plane with four invariants:

1. **Single Policy Registry with Ratchet (`plugin/policy/rules-registry.json`):** Inventory every rule in `plugin/rules/*.md` with explicit `kind` (`invariant` or `judgment`), `enforcement` layers, `enforcedBy` file paths, `fixtures`, and `coveredRuleSections`. Track a `ratchetBaseline` (`maxGaps`, `lockedRuleIds`, `maxTestSkips: 0`, `minFixtureCount`). Gaps may only stay equal or shrink, never grow.
2. **Zero-Popup Hard Ratchets (`deny`, never `force_ask` spam):** Block weakening actions deterministically in `edit-guard.mjs`, `safety-guard.mjs`, and `policy-registry.test.mjs` while letting additive or tightening changes pass automatically. Protected surfaces include `evals/baseline.json` (must be written by `evals/run-evals.mjs --update-baseline`), existing `evals/fixtures/**/*.json` (cannot flip positive expected decisions to `allow` or remove `matchPatterns`), test suites (`plugin/tests/**`, `tests/**`: zero `.skip`/`.only`/`.todo`), and `plugin/policy/rules-registry.json` (cannot delete locked rules or raise `maxGaps`).
3. **Anti-MD-Only & Anti-Fake-Green Verification:**
   - `stop-guard.mjs` checks that edits introducing new imperative clauses (`MUST`, `NEVER`, `wajib`, `dilarang`) in `plugin/rules/*.md` or `plugin/skills/*/SKILL.md` are accompanied by changes to `plugin/policy/rules-registry.json` and either executable enforcement code/tests or a `judgment-shadow` rubric.
   - `stop-guard.mjs` checks that final responses claiming zero errors or passing tests after modifying files actually have a matching `run_command` tool call with `exit_code: 0` in the current turn's transcript.
   - `evals/run-evals.mjs --verify-mutation` mutates temporary copies of each guard hook to return `allow` (or `{}` for `stop-guard`) and fails if any positive fixture still passes.
4. **Jev AI in Shadow Mode for `kind: judgment` (`plugin/scripts/eval-judgment.mjs`):** Evaluate qualitative rules via TypeSafe AI's System One API (`POST https://api.typesafe.ai/v1/systemone`) with automatic secret redaction and English rubrics. Enforce a one-way escalation contract (`applyJudgmentEscalation`): semantic judgments may escalate `allow` to `force_ask` or `continue`, never downgrade deterministic `deny` or `force_ask` decisions to `allow`. Missing API keys, timeouts, or network errors produce an explicit `UNKNOWN` state instead of `PASS`.

## Consequences

- Agents cannot resolve discipline changes solely by editing Markdown prose.
- Routine additive changes (new tests, new fixtures, tighter hooks) proceed without interrupting the user.
- Weakening tests or inflating pass claims is blocked programmatically and caught by mutation proof in CI.
- Jev shadow results can be calibrated on labeled fixtures before enabling any live escalation.
- Preserves existing ADR 0002 (Antigravity-only plugin distribution inside `plugin/`) and ADR 0003 (split kit/template boundary).
