import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { evaluateStop, getAddedRuleLines } from '../hooks/stop-guard.mjs'

const PLUGIN_ROOT = resolve(import.meta.dirname, '..')
const EDIT_GUARD = join(PLUGIN_ROOT, 'hooks', 'edit-guard.mjs')
const SAFETY_GUARD = join(PLUGIN_ROOT, 'hooks', 'safety-guard.mjs')

// Build forbidden test-skip call snippets dynamically so edit-guard allows writing this test.
const IT_SKIP_CALL = `${['it', 'skip'].join('.')}('skipped', () => {})`
const TEST_ONLY_CALL = `${['test', 'only'].join('.')}('focused', () => {})`
const IT_TODO_CALL = `${['it', 'todo'].join('.')}('later')`

function runEditGuard(toolName, args, cwd = PLUGIN_ROOT) {
  const res = spawnSync(process.execPath, [EDIT_GUARD], {
    input: JSON.stringify({ cwd, toolCall: { name: toolName, args } }),
    encoding: 'utf8',
  })
  assert.equal(res.status, 0, `edit-guard exited ${res.status}: ${res.stderr}`)
  return JSON.parse(res.stdout.trim())
}

function runSafetyGuard(commandLine, cwd = PLUGIN_ROOT, extraPayload = {}) {
  const res = spawnSync(process.execPath, [SAFETY_GUARD], {
    input: JSON.stringify({
      cwd,
      ...extraPayload,
      toolCall: { name: 'run_command', args: { CommandLine: commandLine } },
    }),
    encoding: 'utf8',
  })
  assert.equal(res.status, 0, `safety-guard exited ${res.status}: ${res.stderr}`)
  return JSON.parse(res.stdout.trim())
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'fmk-sealed-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function writeJson(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

describe('sealed guards: edit-guard.mjs', () => {
  it('blocks direct edit_file and write_file to evals/baseline.json', () => {
    const writeRes = runEditGuard('write_file', {
      Path: 'evals/baseline.json',
      Content: '{"total":0}',
    })
    assert.equal(writeRes.decision, 'deny')
    assert.match(writeRes.reason, /baseline\.json/)

    const editRes = runEditGuard('edit_file', {
      Path: '/repo/evals/baseline.json',
      Target: '"passed": 30',
      Replacement: '"passed": 0',
    })
    assert.equal(editRes.decision, 'deny')
    assert.match(editRes.reason, /sealed/i)
  })

  it('blocks test skips, focused tests, and todo tests while allowing normal tests and comments', () => {
    for (const snippet of [IT_SKIP_CALL, TEST_ONLY_CALL, IT_TODO_CALL]) {
      const res = runEditGuard('write_file', {
        Path: 'plugin/tests/sample.test.mjs',
        Content: `import { it, test } from 'node:test'\n${snippet}\n`,
      })
      assert.equal(res.decision, 'deny', `Expected deny for: ${snippet}`)
    }

    const commentRes = runEditGuard('write_file', {
      Path: 'plugin/tests/sample.test.mjs',
      Content: [
        `// Never use ${IT_SKIP_CALL}`,
        "import assert from 'node:assert/strict'",
        "import { it } from 'node:test'",
        "it('works', () => { assert.equal(1, 1) })",
      ].join('\n'),
    })
    assert.equal(commentRes.decision, 'allow')
  })

  it('blocks weakening existing eval fixtures while allowing new or strengthened fixtures', () => {
    withTempDir((dir) => {
      const fixtureRel = 'evals/fixtures/positive/sample-deny.json'
      const fixturePath = join(dir, fixtureRel)
      const original = {
        id: 'sample-deny',
        target: 'edit-guard',
        expected: {
          decision: 'deny',
          matchPatterns: ['blocked', 'service_role'],
        },
      }
      writeJson(fixturePath, original)

      const downgrade = runEditGuard(
        'edit_file',
        {
          Path: fixtureRel,
          Target: '"decision": "deny"',
          Replacement: '"decision": "allow"',
        },
        dir,
      )
      assert.equal(downgrade.decision, 'deny')
      assert.match(downgrade.reason, /weaken/i)

      const dropPattern = runEditGuard(
        'write_file',
        {
          Path: fixturePath,
          Content: JSON.stringify({
            ...original,
            expected: { decision: 'deny', matchPatterns: ['blocked'] },
          }),
        },
        dir,
      )
      assert.equal(dropPattern.decision, 'deny')
      assert.match(dropPattern.reason, /matchPatterns/)

      const newFixture = runEditGuard(
        'write_file',
        {
          Path: 'evals/fixtures/positive/brand-new.json',
          Content: JSON.stringify({
            id: 'brand-new',
            target: 'edit-guard',
            expected: { decision: 'allow' },
          }),
        },
        dir,
      )
      assert.equal(newFixture.decision, 'allow')

      const strengthen = runEditGuard(
        'write_file',
        {
          Path: fixturePath,
          Content: JSON.stringify({
            ...original,
            expected: {
              decision: 'deny',
              matchPatterns: ['blocked', 'service_role', 'JWT'],
            },
          }),
        },
        dir,
      )
      assert.equal(strengthen.decision, 'allow')
    })
  })

  it('blocks shrinking plugin/policy/rules-registry.json while allowing tightening and adding rules', () => {
    withTempDir((dir) => {
      const regRel = 'plugin/policy/rules-registry.json'
      const regPath = join(dir, regRel)
      const baseRegistry = {
        schemaVersion: 1,
        ratchetBaseline: {
          maxGaps: 3,
          maxTestSkips: 0,
          minFixtureCount: 30,
          lockedRuleIds: ['rule-a'],
        },
        coveredRulePatterns: [],
        rules: [
          { id: 'rule-a', status: 'enforced' },
          { id: 'rule-b', status: 'gap' },
        ],
      }
      writeJson(regPath, baseRegistry)

      const raiseGaps = runEditGuard(
        'write_file',
        {
          Path: regPath,
          Content: JSON.stringify({
            ...baseRegistry,
            ratchetBaseline: { ...baseRegistry.ratchetBaseline, maxGaps: 4 },
          }),
        },
        dir,
      )
      assert.equal(raiseGaps.decision, 'deny')
      assert.match(raiseGaps.reason, /maxGaps/)

      const lowerFixtures = runEditGuard(
        'write_file',
        {
          Path: regPath,
          Content: JSON.stringify({
            ...baseRegistry,
            ratchetBaseline: { ...baseRegistry.ratchetBaseline, minFixtureCount: 20 },
          }),
        },
        dir,
      )
      assert.equal(lowerFixtures.decision, 'deny')
      assert.match(lowerFixtures.reason, /minFixtureCount/)

      const dropLocked = runEditGuard(
        'write_file',
        {
          Path: regPath,
          Content: JSON.stringify({
            ...baseRegistry,
            ratchetBaseline: { ...baseRegistry.ratchetBaseline, lockedRuleIds: [] },
          }),
        },
        dir,
      )
      assert.equal(dropLocked.decision, 'deny')
      assert.match(dropLocked.reason, /locked rule/i)

      const deleteRule = runEditGuard(
        'write_file',
        {
          Path: regPath,
          Content: JSON.stringify({
            ...baseRegistry,
            rules: [{ id: 'rule-a', status: 'enforced' }],
          }),
        },
        dir,
      )
      assert.equal(deleteRule.decision, 'deny')
      assert.match(deleteRule.reason, /delete existing rule/i)

      const downgradeRule = runEditGuard(
        'write_file',
        {
          Path: regPath,
          Content: JSON.stringify({
            ...baseRegistry,
            rules: [
              { id: 'rule-a', status: 'gap' },
              { id: 'rule-b', status: 'gap' },
            ],
          }),
        },
        dir,
      )
      assert.equal(downgradeRule.decision, 'deny')
      assert.match(downgradeRule.reason, /downgrade enforced rule/i)

      const tightenAndAdd = runEditGuard(
        'write_file',
        {
          Path: regPath,
          Content: JSON.stringify({
            ...baseRegistry,
            ratchetBaseline: {
              ...baseRegistry.ratchetBaseline,
              maxGaps: 2,
              minFixtureCount: 38,
              lockedRuleIds: ['rule-a', 'rule-c'],
            },
            rules: [
              { id: 'rule-a', status: 'enforced' },
              { id: 'rule-b', status: 'enforced' },
              { id: 'rule-c', status: 'enforced' },
            ],
          }),
        },
        dir,
      )
      assert.equal(tightenAndAdd.decision, 'allow')
    })
  })
})

describe('sealed guards: safety-guard.mjs', () => {
  it('blocks rm, git rm, and unlink on sealed verifier and policy files', () => {
    const blockedCommands = [
      'rm evals/baseline.json',
      'rm -rf evals/fixtures/',
      'git rm evals/fixtures/positive/edit-clickable-div.json',
      'rm -rf plugin/tests/',
      'unlink plugin/policy/rules-registry.json',
      'git rm plugin/policy/rules-registry.json',
    ]
    for (const cmd of blockedCommands) {
      const res = runSafetyGuard(cmd)
      assert.equal(res.decision, 'deny', `Expected deny for: ${cmd}`)
      assert.match(res.reason, /sealed verifier/i)
    }
  })

  it('allows rm on normal temporary files', () => {
    assert.equal(runSafetyGuard('rm /tmp/scratch-output.log').decision, 'allow')
    assert.equal(runSafetyGuard('rm -f dist/preview.js').decision, 'allow')
  })

  it('enforces Refs #N on High Expected Pain or multi-file commits on GitHub feature branches', () => {
    withTempDir((dir) => {
      execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['checkout', '-B', 'feat/guard-gap'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['config', 'user.email', 'test@example.com'], {
        cwd: dir,
        stdio: 'ignore',
      })
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/app.git'], {
        cwd: dir,
        stdio: 'ignore',
      })

      mkdirSync(join(dir, 'plugin', 'hooks'), { recursive: true })
      writeFileSync(join(dir, 'plugin', 'hooks', 'sample.mjs'), 'export const x = 1\n', 'utf8')
      execFileSync('git', ['add', 'plugin/hooks/sample.mjs'], { cwd: dir, stdio: 'ignore' })

      const missingRefs = runSafetyGuard('git commit -m "feat: tweak hook"', dir)
      assert.equal(missingRefs.decision, 'deny')
      assert.match(missingRefs.reason, /Refs #N/)

      const withRefs = runSafetyGuard('git commit -m "feat: tweak hook" -m "Refs #326"', dir)
      assert.equal(withRefs.decision, 'allow')

      const withNoIssue = runSafetyGuard(
        'git commit -m "chore: small tweak" -m "No-Issue: typo"',
        dir,
      )
      assert.equal(withNoIssue.decision, 'allow')

      // Reset index and test 1 low-pain file (allowed) vs 3 low-pain files (denied)
      execFileSync('git', ['reset'], { cwd: dir, stdio: 'ignore' })
      writeFileSync(join(dir, 'a.txt'), 'a\n', 'utf8')
      execFileSync('git', ['add', 'a.txt'], { cwd: dir, stdio: 'ignore' })
      assert.equal(runSafetyGuard('git commit -m "docs: single file"', dir).decision, 'allow')

      writeFileSync(join(dir, 'b.txt'), 'b\n', 'utf8')
      writeFileSync(join(dir, 'c.txt'), 'c\n', 'utf8')
      execFileSync('git', ['add', 'b.txt', 'c.txt'], { cwd: dir, stdio: 'ignore' })
      const threeFiles = runSafetyGuard('git commit -m "chore: three files"', dir)
      assert.equal(threeFiles.decision, 'deny')
      assert.match(threeFiles.reason, /3 staged file\(s\)/)
    })
  })

  it('requires issue linkage in non-draft staging PR body and body-file', () => {
    withTempDir((dir) => {
      const noLink = runSafetyGuard(
        'gh pr create --base staging --head feat/x --title "Test" --body "Summary only"',
        dir,
      )
      assert.equal(noLink.decision, 'deny')
      assert.match(noLink.reason, /reference a GitHub Issue/i)

      assert.equal(
        runSafetyGuard(
          'gh pr create --base staging --head feat/x --title "Test" --body "Closes #326"',
          dir,
        ).decision,
        'allow',
      )

      assert.equal(
        runSafetyGuard(
          'gh pr create --base staging --head feat/x --draft --title "WIP" --body "Draft"',
          dir,
        ).decision,
        'allow',
      )

      assert.equal(
        runSafetyGuard(
          'gh pr create --base staging --head release-please--branches--main --title "Release" --body "Automated"',
          dir,
        ).decision,
        'allow',
      )

      const badBodyFile = join(dir, 'bad-pr.md')
      const goodBodyFile = join(dir, 'good-pr.md')
      writeFileSync(badBodyFile, 'Plain summary without issue link\n', 'utf8')
      writeFileSync(goodBodyFile, 'Fixes #12\n', 'utf8')

      assert.equal(
        runSafetyGuard(
          `gh pr create --base staging --head feat/x --title "Test" --body-file ${badBodyFile}`,
          dir,
        ).decision,
        'deny',
      )
      assert.equal(
        runSafetyGuard(
          `gh pr create --base staging --head feat/x --title "Test" --body-file ${goodBodyFile}`,
          dir,
        ).decision,
        'allow',
      )
    })
  })

  it('requires statusCheckRollup inspection before reopening a PR or closing a bot PR to reopen', () => {
    withTempDir((dir) => {
      const extra = { conversationId: 'conv-rollup-test', artifactDirectoryPath: dir }

      const blockedReopen = runSafetyGuard(
        'GH_TOKEN=tok gh pr reopen 99 --repo acme/app',
        dir,
        extra,
      )
      assert.equal(blockedReopen.decision, 'deny')
      assert.match(blockedReopen.reason, /statusCheckRollup/)

      const blockedChainedClose = runSafetyGuard(
        'GH_TOKEN=tok gh pr close 99 --repo acme/app && GH_TOKEN=tok gh pr reopen 99 --repo acme/app',
        dir,
        extra,
      )
      assert.equal(blockedChainedClose.decision, 'deny')
      assert.match(blockedChainedClose.reason, /statusCheckRollup/)

      const blockedBotClose = runSafetyGuard(
        'GH_TOKEN=tok gh pr close release-please--branches--main --repo acme/app',
        dir,
        extra,
      )
      assert.equal(blockedBotClose.decision, 'deny')
      assert.match(blockedBotClose.reason, /statusCheckRollup/)

      // Same-command chain passes
      assert.equal(
        runSafetyGuard(
          'gh pr view 99 --repo acme/app --json statusCheckRollup && GH_TOKEN=tok gh pr reopen 99 --repo acme/app',
          dir,
          { conversationId: 'conv-chain-test', artifactDirectoryPath: dir },
        ).decision,
        'allow',
      )

      // Cross-call persistence via scratch state file passes for checked PR, still blocks unchecked PR
      assert.equal(
        runSafetyGuard('gh pr view 101 --repo acme/app --json statusCheckRollup', dir, extra)
          .decision,
        'allow',
      )
      assert.equal(
        runSafetyGuard('GH_TOKEN=tok gh pr reopen 101 --repo acme/app', dir, extra).decision,
        'allow',
      )
      assert.equal(
        runSafetyGuard('GH_TOKEN=tok gh pr reopen 102 --repo acme/app', dir, extra).decision,
        'deny',
      )
    })
  })
})

describe('sealed guards: stop-guard.mjs', () => {
  it('blocks imperative prose additions in plugin/rules/AGENTS.md without registry + enforcer', () => {
    const mdOnly = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['plugin/rules/AGENTS.md'],
        addedRuleLines: ['plugin/rules/AGENTS.md: - **New rule:** MUST never skip checks.'],
        lastAssistantText: 'Updated rule documentation.',
      },
    )
    assert.equal(mdOnly.decision, 'continue')
    assert.match(mdOnly.reason, /Anti-MD-Only/)

    const registryOnly = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['plugin/rules/AGENTS.md', 'plugin/policy/rules-registry.json'],
        addedRuleLines: ['plugin/rules/AGENTS.md: - **New rule:** MUST never skip checks.'],
        lastAssistantText: 'Registered rule.',
      },
    )
    assert.equal(registryOnly.decision, 'continue')
    assert.match(registryOnly.reason, /Anti-MD-Only/)

    const withRegistryAndEnforcer = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: [
          'plugin/rules/AGENTS.md',
          'plugin/policy/rules-registry.json',
          'plugin/hooks/edit-guard.mjs',
        ],
        addedRuleLines: ['plugin/rules/AGENTS.md: - **New rule:** MUST never skip checks.'],
        lastAssistantText: 'Updated rule, registry, and hook.',
      },
    )
    assert.deepEqual(withRegistryAndEnforcer, {})
  })

  it('detects added MUST/NEVER lines via getAddedRuleLines in a git repo', () => {
    withTempDir((dir) => {
      const rulePath = join(dir, 'plugin', 'rules', 'AGENTS.md')
      mkdirSync(dirname(rulePath), { recursive: true })
      writeFileSync(rulePath, '# Rules\n\n- **Base:** Keep code clean.\n', 'utf8')
      execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['config', 'user.email', 'test@example.com'], {
        cwd: dir,
        stdio: 'ignore',
      })
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['add', 'plugin/rules/AGENTS.md'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })

      appendFileSync(rulePath, '- **Extra:** NEVER commit secrets.\n', 'utf8')
      const added = getAddedRuleLines(dir, ['plugin/rules/AGENTS.md'])
      assert.equal(added.length, 1)
      assert.match(added[0], /NEVER commit secrets/)
    })
  })

  it('blocks unverified zero-error claims and allows when matching exit_code 0 verification ran', () => {
    const unverified = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['plugin/hooks/edit-guard.mjs'],
        transcriptEntries: [
          { type: 'USER_INPUT', content: 'fix the guard' },
          {
            type: 'PLANNER_RESPONSE',
            tool_calls: [
              { name: 'run_command', args: { CommandLine: '"git status --short"' } },
            ],
          },
          { type: 'GENERIC', status: 'DONE', exit_code: 0, content: 'M plugin/hooks/edit-guard.mjs' },
        ],
        lastAssistantText: 'Done, all tests pass with zero errors.',
      },
    )
    assert.equal(unverified.decision, 'continue')
    assert.match(unverified.reason, /Anti-Fake-Green/)

    const failedVerify = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['plugin/hooks/edit-guard.mjs'],
        transcriptEntries: [
          { type: 'USER_INPUT', content: 'fix the guard' },
          {
            type: 'PLANNER_RESPONSE',
            tool_calls: [
              { name: 'run_command', args: { CommandLine: '"npm run test:plugin"' } },
            ],
          },
          { type: 'GENERIC', status: 'ERROR', exit_code: 1, content: '1 failing' },
        ],
        lastAssistantText: 'All tests pass with zero errors.',
      },
    )
    assert.equal(failedVerify.decision, 'continue')
    assert.match(failedVerify.reason, /Anti-Fake-Green/)

    const verified = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['plugin/hooks/edit-guard.mjs'],
        transcriptEntries: [
          { type: 'USER_INPUT', content: 'fix the guard' },
          {
            type: 'PLANNER_RESPONSE',
            tool_calls: [
              { name: 'run_command', args: { CommandLine: '"npm run test:plugin"' } },
            ],
          },
          { type: 'GENERIC', status: 'DONE', exit_code: 0, content: 'pass 42, fail 0' },
        ],
        lastAssistantText: 'All tests pass with zero errors.',
      },
    )
    assert.deepEqual(verified, {})
  })
})
