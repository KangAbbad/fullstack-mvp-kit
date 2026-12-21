import assert from 'node:assert/strict'
import { execSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, describe, it } from 'node:test'

const ROOT = resolve(import.meta.dirname, '..')
const HOOK_SCRIPT = join(ROOT, 'hooks', 'safety-guard.mjs')

function runHook(commandLine, { cwd = ROOT, toolName = 'run_command' } = {}) {
  const payload = JSON.stringify({
    cwd,
    toolCall: {
      name: toolName,
      args: { CommandLine: commandLine },
    },
  })

  const res = spawnSync(process.execPath, [HOOK_SCRIPT], {
    input: payload,
    encoding: 'utf8',
  })

  assert.equal(res.status, 0, `Hook exited with ${res.status}: ${res.stderr}`)
  return JSON.parse(res.stdout.trim())
}

function initTempGitRepo(prefix, { createStaging = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  }

  execSync('git init -b main', { cwd: dir, stdio: 'ignore', env: gitEnv })
  execSync('git commit --allow-empty -m "init"', { cwd: dir, stdio: 'ignore', env: gitEnv })
  if (createStaging) {
    execSync('git branch staging', { cwd: dir, stdio: 'ignore', env: gitEnv })
  }
  return dir
}

describe('hooks/safety-guard.mjs', () => {
  let repoWithStaging
  let repoMainOnly

  before(() => {
    repoWithStaging = initTempGitRepo('fmk-with-staging-', { createStaging: true })
    repoMainOnly = initTempGitRepo('fmk-main-only-', { createStaging: false })
  })

  after(() => {
    if (repoWithStaging) rmSync(repoWithStaging, { recursive: true, force: true })
    if (repoMainOnly) rmSync(repoMainOnly, { recursive: true, force: true })
  })

  describe('git add guard', () => {
    it('denies git add -A', () => {
      assert.equal(runHook('git add -A').decision, 'deny')
    })

    it('denies git add --all', () => {
      assert.equal(runHook('git add --all').decision, 'deny')
    })

    it('denies git add .', () => {
      assert.equal(runHook('git add .').decision, 'deny')
    })

    it('denies chained git add .', () => {
      assert.equal(runHook('git add . && git status').decision, 'deny')
    })

    it('allows explicit file paths', () => {
      assert.equal(runHook('git add plugin.json hooks.json').decision, 'allow')
    })

    it('allows git add -u', () => {
      assert.equal(runHook('git add -u').decision, 'allow')
    })

    it('ignores bulk git add inside quoted text', () => {
      assert.equal(runHook('echo "never run git add -A"').decision, 'allow')
    })
  })

  describe('git commit hook-bypass guard', () => {
    it('denies git commit --no-verify', () => {
      assert.equal(runHook('git commit --no-verify -m "wip"').decision, 'deny')
    })

    it('denies git commit -n', () => {
      assert.equal(runHook('git commit -n -m "wip"').decision, 'deny')
    })

    it('allows normal git commit', () => {
      assert.equal(runHook('git commit -m "feat: add tests"').decision, 'allow')
    })

    it('allows commit messages that mention --no-verify inside quotes', () => {
      assert.equal(
        runHook('git commit -m "docs: explain why --no-verify is blocked"').decision,
        'allow',
      )
    })
  })

  describe('git push to main guard', () => {
    it('denies direct git push origin main when staging branch exists', () => {
      assert.equal(runHook('git push origin main', { cwd: repoWithStaging }).decision, 'deny')
    })

    it('denies git push origin HEAD:main when staging branch exists', () => {
      assert.equal(runHook('git push origin HEAD:main', { cwd: repoWithStaging }).decision, 'deny')
    })

    it('denies git push -u origin main when staging branch exists', () => {
      assert.equal(runHook('git push -u origin main', { cwd: repoWithStaging }).decision, 'deny')
    })

    it('returns force_ask on single-branch repo without staging', () => {
      assert.equal(runHook('git push origin main', { cwd: repoMainOnly }).decision, 'force_ask')
    })

    it('allows git push origin staging', () => {
      assert.equal(runHook('git push origin staging', { cwd: repoWithStaging }).decision, 'allow')
    })

    it('allows git push to feature branch', () => {
      assert.equal(
        runHook('git push -u origin feat/ci-and-test-suite', { cwd: repoWithStaging }).decision,
        'allow',
      )
    })
  })

  describe('protected branch deletion guard (main & staging)', () => {
    it('denies deleting local main or staging branches', () => {
      assert.equal(runHook('git branch -d main', { cwd: repoWithStaging }).decision, 'deny')
      assert.equal(runHook('git branch -D staging', { cwd: repoWithStaging }).decision, 'deny')
      assert.equal(
        runHook('git branch --delete staging', { cwd: repoWithStaging }).decision,
        'deny',
      )
    })

    it('denies deleting remote main or staging via git push', () => {
      assert.equal(
        runHook('git push origin --delete main', { cwd: repoWithStaging }).decision,
        'deny',
      )
      assert.equal(
        runHook('git push origin --delete staging', { cwd: repoWithStaging }).decision,
        'deny',
      )
      assert.equal(runHook('git push origin -d staging', { cwd: repoWithStaging }).decision, 'deny')
      assert.equal(runHook('git push origin :staging', { cwd: repoWithStaging }).decision, 'deny')
      assert.equal(
        runHook('git push origin :refs/heads/main', { cwd: repoWithStaging }).decision,
        'deny',
      )
    })

    it('denies deleting main or staging via gh api DELETE', () => {
      assert.equal(
        runHook('gh api --method DELETE repos/owner/repo/git/refs/heads/staging').decision,
        'deny',
      )
      assert.equal(
        runHook('gh api -X DELETE repos/owner/repo/git/refs/heads/main').decision,
        'deny',
      )
    })

    it('allows deleting feature branches locally and remotely', () => {
      assert.equal(
        runHook('git branch -d feat/my-feature', { cwd: repoWithStaging }).decision,
        'allow',
      )
      assert.equal(
        runHook('git push origin --delete feat/my-feature', { cwd: repoWithStaging }).decision,
        'allow',
      )
    })
  })

  describe('wrangler mutating commands guard', () => {
    it('denies unprofiled wrangler deploy', () => {
      assert.equal(runHook('wrangler deploy').decision, 'deny')
    })

    it('denies unprofiled wrangler secret put', () => {
      assert.equal(runHook('npx wrangler secret put API_KEY').decision, 'deny')
    })

    it('denies unprofiled wrangler r2 bucket create', () => {
      assert.equal(runHook('wrangler r2 bucket create my-bucket').decision, 'deny')
    })

    it('denies unprofiled wrangler d1 execute', () => {
      assert.equal(runHook('wrangler d1 execute app-db --remote').decision, 'deny')
    })

    it('denies unprofiled wrangler hyperdrive update', () => {
      assert.equal(runHook('wrangler hyperdrive update cfg-123').decision, 'deny')
    })

    it('denies unprofiled wrangler kv namespace delete', () => {
      assert.equal(runHook('wrangler kv namespace delete --namespace-id=abc').decision, 'deny')
    })

    it('allows wrangler deploy with --profile <name>', () => {
      assert.equal(runHook('wrangler deploy --profile prod').decision, 'allow')
    })

    it('allows wrangler deploy with --profile=<name>', () => {
      assert.equal(runHook('wrangler deploy --profile=staging').decision, 'allow')
    })

    it('allows wrangler deploy with --dry-run', () => {
      assert.equal(runHook('wrangler deploy --dry-run').decision, 'allow')
    })

    it('allows non-mutating wrangler whoami', () => {
      assert.equal(runHook('wrangler whoami').decision, 'allow')
    })
  })

  describe('hardening (task 05)', () => {
    let featureRepo
    let stagingCheckout
    before(() => {
      featureRepo = initTempGitRepo('fmk-feature-', { createStaging: true })
      execSync('git checkout -q -b feat/x', { cwd: featureRepo, stdio: 'ignore' })
      stagingCheckout = initTempGitRepo('fmk-stagingco-', { createStaging: true })
      execSync('git checkout -q staging', { cwd: stagingCheckout, stdio: 'ignore' })
    })
    after(() => {
      rmSync(featureRepo, { recursive: true, force: true })
      rmSync(stagingCheckout, { recursive: true, force: true })
    })

    it('denies git add -A hidden between quote-bearing echos', () => {
      assert.equal(runHook(`echo '"' && git add -A && echo '"'`).decision, 'deny')
    })
    it('denies git add -A after an unterminated quote', () => {
      assert.equal(runHook(`echo "oops; git add -A`).decision, 'deny')
    })
    it('denies git add -A inside command substitution in double quotes', () => {
      assert.equal(runHook(`echo "$(git add -A)"`).decision, 'deny')
    })
    it('denies git -C <dir> add -A', () => {
      assert.equal(runHook('git -C /tmp add -A').decision, 'deny')
    })
    it('allows quoted mention of git add -A', () => {
      assert.equal(runHook(`echo 'git add -A' && git add src/a.ts`).decision, 'allow')
    })

    it('denies bare git push on main with staging', () => {
      assert.equal(runHook('git push', { cwd: repoWithStaging }).decision, 'deny')
    })
    it('denies git push origin HEAD on main with staging', () => {
      assert.equal(runHook('git push origin HEAD', { cwd: repoWithStaging }).decision, 'deny')
    })
    it('force_asks bare git push on main without staging', () => {
      assert.equal(runHook('git push', { cwd: repoMainOnly }).decision, 'force_ask')
    })
    it('allows bare git push on feature branch', () => {
      assert.equal(runHook('git push', { cwd: featureRepo }).decision, 'allow')
    })
    it('resolves git -C to the target repo', () => {
      assert.equal(runHook(`git -C ${repoWithStaging} push`, { cwd: featureRepo }).decision, 'deny')
      assert.equal(
        runHook(`git -C "${featureRepo}" push`, { cwd: repoWithStaging }).decision,
        'allow',
      )
    })
    it('denies git push origin HEAD:main from a feature branch', () => {
      assert.equal(runHook('git push origin HEAD:main', { cwd: featureRepo }).decision, 'deny')
    })

    it('denies gh pr create --base main from feature branch', () => {
      assert.equal(runHook('gh pr create --base main', { cwd: featureRepo }).decision, 'deny')
      assert.equal(runHook('gh pr create -B main --fill', { cwd: featureRepo }).decision, 'deny')
      assert.equal(
        runHook('gh pr create --base=main --head feat/y', { cwd: stagingCheckout }).decision,
        'deny',
      )
    })
    it('allows gh pr create --base main from staging or release-please', () => {
      assert.equal(runHook('gh pr create --base main', { cwd: stagingCheckout }).decision, 'allow')
      assert.equal(
        runHook('gh pr create --base main --head release-please--branches--main', {
          cwd: featureRepo,
        }).decision,
        'allow',
      )
    })
    it('allows gh pr create --base staging from feature branch', () => {
      assert.equal(runHook('gh pr create --base staging', { cwd: featureRepo }).decision, 'allow')
    })

    it('denies gh pr merge --delete-branch on staging', () => {
      assert.equal(
        runHook('gh pr merge --delete-branch', { cwd: stagingCheckout }).decision,
        'deny',
      )
      assert.equal(runHook('gh pr merge -d staging', { cwd: featureRepo }).decision, 'deny')
      assert.equal(runHook('gh pr merge --squash -d', { cwd: stagingCheckout }).decision, 'deny')
    })
    it('allows gh pr merge --delete-branch on feature branch', () => {
      assert.equal(
        runHook('gh pr merge --squash --delete-branch', { cwd: featureRepo }).decision,
        'allow',
      )
    })
    it('allows gh pr merge without --delete-branch on staging', () => {
      assert.equal(runHook('gh pr merge --merge', { cwd: stagingCheckout }).decision, 'allow')
    })

    it('denies gh auth switch', () => {
      const r = runHook('gh auth switch -u someone')
      assert.equal(r.decision, 'deny')
      assert.match(r.reason, /GH_TOKEN/)
    })
    it('allows gh auth token / status', () => {
      assert.equal(runHook('gh auth status').decision, 'allow')
      assert.equal(
        runHook('GH_TOKEN="$(gh auth token -h github.com -u me)" gh pr list').decision,
        'allow',
      )
    })

    it('denies grouped PR Closes syntax and allows separate Closes lines', () => {
      assert.equal(
        runHook('gh pr create --base staging --body "Closes #1, #2"', { cwd: featureRepo }).decision,
        'deny',
      )
      assert.equal(
        runHook('gh pr create --base staging --body "Closes #1\nCloses #2"', { cwd: featureRepo })
          .decision,
        'allow',
      )
    })

    it('denies shell sleep polling loops', () => {
      assert.equal(runHook('while true; do sleep 5; done').decision, 'deny')
      assert.equal(runHook('echo "normal command" && git status').decision, 'allow')
    })
  })

  describe('per-process GH_TOKEN scoping guard', () => {
    let originRepo
    let aliasOriginRepo
    let nonGitDir

    before(() => {
      originRepo = initTempGitRepo('fmk-gh-origin-', { createStaging: true })
      execSync('git checkout -b feat/test', { cwd: originRepo, stdio: 'ignore' })
      execSync('git remote add origin git@github.com:acme/sample-app.git', {
        cwd: originRepo,
        stdio: 'ignore',
      })

      aliasOriginRepo = initTempGitRepo('fmk-gh-alias-', { createStaging: true })
      execSync('git checkout -b feat/test', { cwd: aliasOriginRepo, stdio: 'ignore' })
      execSync('git remote add origin git@github.com-work:my-org/portal.git', {
        cwd: aliasOriginRepo,
        stdio: 'ignore',
      })

      nonGitDir = mkdtempSync(join(tmpdir(), 'fmk-gh-non-git-'))
    })

    after(() => {
      if (originRepo) rmSync(originRepo, { recursive: true, force: true })
      if (aliasOriginRepo) rmSync(aliasOriginRepo, { recursive: true, force: true })
      if (nonGitDir) rmSync(nonGitDir, { recursive: true, force: true })
    })

    it('denies mutating gh commands without GH_TOKEN in a GitHub repo', () => {
      const r = runHook('gh pr create --base staging --title "test" --body "Closes #1"', {
        cwd: originRepo,
      })
      assert.equal(r.decision, 'deny')
      assert.match(r.reason, /acme\/sample-app/)
      assert.match(r.reason, /GH_TOKEN=/)

      assert.equal(
        runHook('gh issue create --title "bug"', { cwd: originRepo }).decision,
        'deny',
      )
      assert.equal(
        runHook('gh api -X POST repos/acme/sample-app/issues -f title="x"', { cwd: originRepo })
          .decision,
        'deny',
      )
      assert.equal(
        runHook('gh release create v0.1.0', { cwd: originRepo }).decision,
        'deny',
      )
      assert.equal(
        runHook('gh pr create --repo acme/sample-app --base staging', { cwd: nonGitDir }).decision,
        'deny',
      )
    })

    it('resolves repo owner across cd segments and SSH host aliases', () => {
      const r = runHook(`cd ${aliasOriginRepo} && gh issue create --title "x"`, { cwd: nonGitDir })
      assert.equal(r.decision, 'deny')
      assert.match(r.reason, /my-org\/portal/)
    })

    it('allows mutating gh commands with inline or exported GH_TOKEN', () => {
      assert.equal(
        runHook(
          'GH_TOKEN="$(gh auth token -h github.com -u acme)" gh pr create --base staging --body "Closes #1"',
          { cwd: originRepo },
        ).decision,
        'allow',
      )
      assert.equal(
        runHook(
          'GH_TOKEN="$(gh auth token -h github.com -u member)" gh issue create --title "org task"',
          { cwd: aliasOriginRepo },
        ).decision,
        'allow',
      )
      assert.equal(
        runHook(
          'export GH_TOKEN="$(gh auth token -h github.com -u acme)" && gh pr create --base staging',
          { cwd: originRepo },
        ).decision,
        'allow',
      )
    })

    it('allows read-only gh commands without GH_TOKEN', () => {
      assert.equal(runHook('gh auth status', { cwd: originRepo }).decision, 'allow')
      assert.equal(runHook('gh pr list', { cwd: originRepo }).decision, 'allow')
      assert.equal(runHook('gh pr view 1 --json title', { cwd: originRepo }).decision, 'allow')
      assert.equal(runHook('gh issue list', { cwd: originRepo }).decision, 'allow')
      assert.equal(
        runHook('gh api repos/acme/sample-app/pulls', { cwd: originRepo }).decision,
        'allow',
      )
    })

    it('still denies gh pr merge --delete-branch on staging even when GH_TOKEN is set', () => {
      const stagingDir = initTempGitRepo('fmk-gh-staging-merge-', { createStaging: true })
      try {
        execSync('git checkout staging', { cwd: stagingDir, stdio: 'ignore' })
        execSync('git remote add origin git@github.com:acme/sample-app.git', {
          cwd: stagingDir,
          stdio: 'ignore',
        })
        assert.equal(
          runHook(
            'GH_TOKEN="$(gh auth token -h github.com -u acme)" gh pr merge --delete-branch',
            { cwd: stagingDir },
          ).decision,
          'deny',
        )
      } finally {
        rmSync(stagingDir, { recursive: true, force: true })
      }
    })
  })

  describe('edge cases', () => {
    it('allows non-run_command tool calls', () => {
      assert.equal(runHook('git add -A', { toolName: 'read_file' }).decision, 'allow')
    })

    it('allows empty stdin gracefully', () => {
      const res = spawnSync(process.execPath, [HOOK_SCRIPT], { input: '', encoding: 'utf8' })
      assert.equal(res.status, 0)
      assert.equal(JSON.parse(res.stdout.trim()).decision, 'allow')
    })

    it('degrades safely in non-git or nonexistent directories without crashing', () => {
      const nonGitDir = mkdtempSync(join(tmpdir(), 'fmk-non-git-'))
      try {
        assert.equal(runHook('npm test', { cwd: nonGitDir }).decision, 'allow')
        assert.equal(runHook('git push origin main', { cwd: nonGitDir }).decision, 'force_ask')
        assert.equal(
          runHook('git status', { cwd: join(nonGitDir, 'missing-subdir') }).decision,
          'allow',
        )
      } finally {
        rmSync(nonGitDir, { recursive: true, force: true })
      }
    })
  })
})
