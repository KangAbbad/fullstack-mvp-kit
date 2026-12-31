# Strategy Handoff GitHub Issues and Setup Guide

Extended Step 6 instructions extracted from `SKILL.md` so the primary skill stays at or below 8 KB.

## GitHub Issue Filters

When mirroring handoff tasks to GitHub Issues (`gh issue create`), scope every mutating `gh` command per process with `GH_TOKEN="$(gh auth token -h github.com -u <owner>)"` (never `gh auth switch`):

- **Labels:** Create standard labels idempotently (`gh label create ... --force`) for Wave (`wave-1`), Area, and Kind (`type:task`).
- **Milestones:** Create the target milestone via `gh api repos/{owner}/{repo}/milestones` and pass `--milestone "<title>"`.
- **Assignees:** Pass `--assignee "@me"` by default.
- **Projects:** Pass `--project "<title>"` when available. If `project` scope is missing, guide the user to run `gh auth refresh -s project` and reply when ready so you can create/link the project and add issues.
- **Types:** Set native Issue Types via `gh api -X PATCH repos/{owner}/{repo}/issues/{number} -f type="Task"` on org repos where supported; otherwise use `type:*` labels.

## Auto-Sync and PR Closure

- Revise task -> `gh issue edit`; add task -> `gh issue create`; remove task -> `gh issue close`.
- Commits include `Refs #N` (never closes issues).
- Staging PRs include separate `Closes #N` lines for every completed task issue and umbrella issue.
- After merge, confirm every issue is closed (`gh issue view <N>`); close manually if still open.

## Not Ready for GitHub Yet

If the user has no GitHub remote yet:
1. Commit `docs/handoff/{YYYYMMDD}-{title}/` locally on `staging`.
2. Give copy-pasteable setup steps: create repo, `gh auth login` (SSH), `git remote add origin git@github.com:<owner>/<repo>.git`, and `git push -u origin staging`.
3. Ask the user to reply once pushed so you can create the issues and start `/swarm` in an isolated worktree.
