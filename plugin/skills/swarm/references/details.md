# Swarm Reference Details

Extended guidance moved out of `SKILL.md` so the primary skill stays at or below 8 KB.

## Dynamic Model Discovery and Quota Fallback

- Run `swarm{action:"models", all:true}` and pass the live model IDs to `node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/check-swarm-models.mjs --json --live-models "<comma-separated-ids>"`.
- The script caches `https://antigravity.google/api/releases.json` (`contentHash` + `latest.models`) and `https://antigravity.google/docs/models.md` in `$PLUGIN_DATA/fullstack-mvp-swarm-models-cache.json` with a 24-hour TTL and offline fallback to `antigravity-guide`.
- On `429 RESOURCE_EXHAUSTED`, run `check-swarm-quota.mjs --json` alongside `swarm{action:"models", all:true}`:
  - **Concurrency spike (`available: true` and `effectivePct >= 20%`):** cap concurrency on that pool to max 2 active workers and sequence queued tasks instead of dumping work onto another pool below `50%`.
  - **True exhaustion (`available: false`, `weekly === 0`, `disabled: true`, or `effectivePct <= 10%`):** only fail over when the target pool has `available: true` and `effectivePct >= 30%`.

## Pre-Flight Budget Zones and Dual-Pool Caps

| Zone | Threshold | Batching |
| :--- | :--- | :--- |
| Safe | `5h >= 75%` and `Weekly >= 50%` | 1-2 waves per batch (max 4-6 tasks before re-check), max 3 Gemini / 2 Claude concurrent |
| Caution | `5h 35%-74%` or `Weekly 20%-49%` | 1 wave at a time, max 2-3 total concurrent workers |
| Critical | `5h < 35%` or `Weekly < 20%` | 1 small sub-batch (1-2 Tier 3/lean Tier 2 tasks) or pause until reset |

Dual-pool split applies only when both pools report `available: true` and `effectivePct >= 30%`. If Gemini is below `65%` 5h (or `< 50%` Weekly) and Claude/GPT has `effectivePct >= 50%`, keep lightweight/verifier tasks on Gemini Tier 3 and place up to 2 parallel Tier 2 authors on Claude/GPT.

## Pre-Flight `ask_question` Options

Always place `(Recommended)` first with no manual numbering or "Other" option, using plain business labels:
- **Tier 1 Policy:** `Cepat (Standar — Perlu Izin untuk Tugas Kritis) (Recommended)`, `Hemat Kuota (Tanpa Model Premium)`, `Maksimal (Kualitas Utama)`
- **Starting Wave Scope:** `Run Wave 1 only (Recommended)`, `Run Waves 1-2 batch`, `Run small 1-2 task sub-batch`
- **Fallback (if `needsManualWeeklyQuestion` is true):** `Both pools >= 50% remaining (Recommended)`, `Gemini Weekly < 50%`, `Claude/GPT Weekly < 50%`, `Both pools < 50%`

## Worker Spawn Examples

```text
swarm{action:"title", title:"feature wave 1"}
swarm{action:"add", name:"parser", model:"<live-tier2-model-id>",
      brief:"You own src/parser.rs. Make failing tests pass without changing tests. Post '@coordinator [done] <summary>' or '@coordinator [blocked] <reason>'."}
swarm{action:"add", name:"monitor", model:"<live-tier3-model-id>",
      brief:"You are this swarm's stall monitor. Load swarm_monitor and post only to break a stall."}
```

## Inter-Wave Hard Stop and Coordinator Protection

- Throttle at `<= 30%` 5h or `< 20%` Weekly (max 2 concurrent workers).
- Hard stop at `<= 15%` 5h, `<= 10%` Weekly, `disabled: true`, or `[quota] low`: stop spawning on the depleted pool, keep coordinator and `monitor` alive by switching them to a healthy pool (`effectivePct >= 30%`), checkpoint-commit, and call `ask_question`.

## Delivery SOP Notes

- Coordinator owns `git commit`, `git push`, `gh pr`, and `gh issue` (never parallel workers).
- Use `GH_TOKEN="$(gh auth token -h github.com -u <owner>)"` per process; never `gh auth switch`.
- Separate `Closes #N` per completed issue in PRs targeting `staging`, watch CI, merge with `--delete-branch`, remove worktree, delete local branch, `git fetch --prune`, fast-forward `staging`, and confirm every issue is closed.
