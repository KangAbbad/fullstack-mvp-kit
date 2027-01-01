import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { handlePreInvocation, handlePreToolUse } from '../hooks/discipline-guard.mjs'
import {
  analyzeStagingPrTurn,
  evaluateStop,
  getVerificationStatusInTurn,
} from '../hooks/stop-guard.mjs'

const PLUGIN_ROOT = resolve(import.meta.dirname, '..')
const EDIT_GUARD = join(PLUGIN_ROOT, 'hooks', 'edit-guard.mjs')
const SAFETY_GUARD = join(PLUGIN_ROOT, 'hooks', 'safety-guard.mjs')

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'fmk-disc-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function runEditGuard(toolName, args, cwd = PLUGIN_ROOT) {
  const res = spawnSync(process.execPath, [EDIT_GUARD], {
    input: JSON.stringify({ cwd, toolCall: { name: toolName, args } }),
    encoding: 'utf8',
  })
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout.trim())
}

function runSafetyGuard(commandLine, cwd = PLUGIN_ROOT) {
  const res = spawnSync(process.execPath, [SAFETY_GUARD], {
    input: JSON.stringify({
      cwd,
      toolCall: { name: 'run_command', args: { CommandLine: commandLine } },
    }),
    encoding: 'utf8',
  })
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout.trim())
}

describe('hooks/discipline-guard.mjs', () => {
  it('injects /swarm reminder on handoff/parallel prompts via PreInvocation', () => {
    withTempDir((dir) => {
      const stateFile = join(dir, 'state.json')
      const out = handlePreInvocation(
        {
          invocationNum: 0,
          conversationId: 'c1',
          lastUserInput: 'Execute docs/handoff/20261231-wave/ parallel tasks',
        },
        { stateFile },
      )
      assert.equal(out.injectSteps.length, 1)
      assert.match(out.injectSteps[0].systemMessage.systemMessage, /skills\/swarm\/SKILL\.md/)

      const optOut = handlePreInvocation(
        {
          invocationNum: 0,
          conversationId: 'c2',
          lastUserInput: 'Execute docs/handoff/20261231-wave/ tanpa swarm',
        },
        { stateFile },
      )
      assert.deepEqual(optOut, {})
    })
  })

  it('requires reading skills/swarm/SKILL.md and running model/quota checks before swarm add', () => {
    withTempDir((dir) => {
      const stateFile = join(dir, 'state.json')
      const base = { conversationId: 'c3', lastUserInput: 'run /swarm', cwd: dir }

      const noSkill = handlePreToolUse(
        { ...base, toolCall: { name: 'swarm', args: { action: 'add', name: 'w1' } } },
        { stateFile },
      )
      assert.equal(noSkill.decision, 'deny')
      assert.match(noSkill.reason, /skills\/swarm\/SKILL\.md/)

      handlePreToolUse(
        {
          ...base,
          toolCall: { name: 'read_file', args: { Path: '/p/plugin/skills/swarm/SKILL.md' } },
        },
        { stateFile },
      )

      const noChecks = handlePreToolUse(
        { ...base, toolCall: { name: 'swarm', args: { action: 'add', name: 'w1' } } },
        { stateFile },
      )
      assert.equal(noChecks.decision, 'deny')
      assert.match(noChecks.reason, /check-swarm-models\.mjs/)

      handlePreToolUse(
        {
          ...base,
          toolCall: { name: 'run_command', args: { CommandLine: 'node check-swarm-models.mjs' } },
        },
        { stateFile },
      )
      handlePreToolUse(
        {
          ...base,
          toolCall: { name: 'run_command', args: { CommandLine: 'node check-swarm-quota.mjs' } },
        },
        { stateFile },
      )

      const allowed = handlePreToolUse(
        { ...base, toolCall: { name: 'swarm', args: { action: 'add', name: 'w1' } } },
        { stateFile },
      )
      assert.equal(allowed.decision, 'allow')
    })
  })

  it('blocks 3rd distinct source file edit until ask_question or active swarm', () => {
    withTempDir((dir) => {
      const stateFile = join(dir, 'state.json')
      const base = { conversationId: 'c4', lastUserInput: 'refactor three modules', cwd: dir }

      assert.equal(
        handlePreToolUse(
          { ...base, toolCall: { name: 'edit_file', args: { Path: 'src/a.ts' } } },
          { stateFile },
        ).decision,
        'allow',
      )
      assert.equal(
        handlePreToolUse(
          { ...base, toolCall: { name: 'edit_file', args: { Path: 'src/b.ts' } } },
          { stateFile },
        ).decision,
        'allow',
      )
      const third = handlePreToolUse(
        { ...base, toolCall: { name: 'edit_file', args: { Path: 'src/c.ts' } } },
        { stateFile },
      )
      assert.equal(third.decision, 'deny')
      assert.match(third.reason, /3 distinct source files/)

      // Blind retry stays blocked until ask_question or swarm activation
      const retryBlocked = handlePreToolUse(
        { ...base, toolCall: { name: 'edit_file', args: { Path: 'src/c.ts' } } },
        { stateFile },
      )
      assert.equal(retryBlocked.decision, 'deny')

      // Unrelated ask_question must NOT clear the /swarm coordination gate
      assert.equal(
        handlePreToolUse(
          {
            ...base,
            toolCall: {
              name: 'ask_question',
              args: {
                questions: [
                  {
                    question: 'Which button label do you prefer?',
                    options: ['(Recommended) Save changes', 'Confirm'],
                  },
                ],
              },
            },
          },
          { stateFile },
        ).decision,
        'allow',
      )
      assert.equal(
        handlePreToolUse(
          { ...base, toolCall: { name: 'edit_file', args: { Path: 'src/c.ts' } } },
          { stateFile },
        ).decision,
        'deny',
      )

      // Asking user via ask_question about swarm/sequential coordination resolves the gate
      assert.equal(
        handlePreToolUse(
          {
            ...base,
            toolCall: {
              name: 'ask_question',
              args: {
                questions: [
                  {
                    question: 'How should we proceed?',
                    options: ['(Recommended) Sequential single-agent', 'Run /swarm in parallel'],
                  },
                ],
              },
            },
          },
          { stateFile },
        ).decision,
        'allow',
      )

      assert.equal(
        handlePreToolUse(
          { ...base, toolCall: { name: 'edit_file', args: { Path: 'src/c.ts' } } },
          { stateFile },
        ).decision,
        'allow',
      )
    })
  })

  it('requires reading docs/adr/ before editing core architecture files when docs/adr exists', () => {
    withTempDir((dir) => {
      mkdirSync(join(dir, 'docs', 'adr'), { recursive: true })
      writeFileSync(join(dir, 'docs', 'adr', 'README.md'), '# ADR\n', 'utf8')
      const stateFile = join(dir, 'state.json')
      const base = { conversationId: 'c5', lastUserInput: 'edit auth', cwd: dir }

      const blocked = handlePreToolUse(
        {
          ...base,
          toolCall: { name: 'edit_file', args: { Path: 'apps/api/src/middleware/auth.ts' } },
        },
        { stateFile },
      )
      assert.equal(blocked.decision, 'deny')
      assert.match(blocked.reason, /docs\/adr\//)

      handlePreToolUse(
        { ...base, toolCall: { name: 'read_file', args: { Path: 'docs/adr/README.md' } } },
        { stateFile },
      )

      const allowed = handlePreToolUse(
        {
          ...base,
          toolCall: { name: 'edit_file', args: { Path: 'apps/api/src/middleware/auth.ts' } },
        },
        { stateFile },
      )
      assert.equal(allowed.decision, 'allow')
    })
  })

  it('enforces (Recommended) tag on first option of ask_question', () => {
    withTempDir((dir) => {
      const stateFile = join(dir, 'state.json')
      const base = { conversationId: 'c6', lastUserInput: 'plan', cwd: dir }

      const bad = handlePreToolUse(
        {
          ...base,
          toolCall: {
            name: 'ask_question',
            args: { questions: [{ question: 'Pick one', options: ['Option A', 'Option B'] }] },
          },
        },
        { stateFile },
      )
      assert.equal(bad.decision, 'deny')
      assert.match(bad.reason, /\(Recommended\)/)

      const good = handlePreToolUse(
        {
          ...base,
          toolCall: {
            name: 'ask_question',
            args: {
              questions: [{ question: 'Pick one', options: ['(Recommended) Option A', 'Option B'] }],
            },
          },
        },
        { stateFile },
      )
      assert.equal(good.decision, 'allow')
    })
  })

  it('blocks one-shot polling schedule timers and >2 consecutive poll tool calls', () => {
    withTempDir((dir) => {
      const stateFile = join(dir, 'state.json')
      const base = { conversationId: 'c7', lastUserInput: 'wait', cwd: dir }

      const badTimer = handlePreToolUse(
        {
          ...base,
          toolCall: {
            name: 'schedule',
            args: { DurationSeconds: 30, Prompt: 'check status of worker' },
          },
        },
        { stateFile },
      )
      assert.equal(badTimer.decision, 'deny')

      const validCron = handlePreToolUse(
        {
          ...base,
          toolCall: {
            name: 'schedule',
            args: { CronExpression: '0 9 * * *', Prompt: 'daily summary' },
          },
        },
        { stateFile },
      )
      assert.equal(validCron.decision, 'allow')

      assert.equal(
        handlePreToolUse({ ...base, toolCall: { name: 'manage_task', args: { Action: 'list' } } }, { stateFile }).decision,
        'allow',
      )
      assert.equal(
        handlePreToolUse({ ...base, toolCall: { name: 'manage_task', args: { Action: 'list' } } }, { stateFile }).decision,
        'allow',
      )
      assert.equal(
        handlePreToolUse({ ...base, toolCall: { name: 'manage_task', args: { Action: 'list' } } }, { stateFile }).decision,
        'deny',
      )
    })
  })
})

describe('PR 1 deterministic extensions: edit-guard, safety-guard, stop-guard', () => {
  it('enforces 8KB cap on growing rule/skill md edits while allowing shrinking edits', () => {
    withTempDir((dir) => {
      const mdPath = join(dir, 'plugin', 'rules', 'sample.md')
      mkdirSync(join(dir, 'plugin', 'rules'), { recursive: true })
      writeFileSync(mdPath, 'a'.repeat(9000), 'utf8')

      assert.equal(
        runEditGuard('write_file', { Path: mdPath, Content: 'a'.repeat(9500) }, dir).decision,
        'deny',
      )
      assert.equal(
        runEditGuard('write_file', { Path: mdPath, Content: 'a'.repeat(7000) }, dir).decision,
        'allow',
      )
    })
  })

  it('blocks manual CHANGELOG.md and version bumps when release-please-config.json exists', () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, 'release-please-config.json'), '{}\n', 'utf8')
      const pkgPath = join(dir, 'package.json')
      writeFileSync(pkgPath, JSON.stringify({ name: 'demo', version: '0.1.0' }), 'utf8')

      assert.equal(
        runEditGuard('write_file', { Path: join(dir, 'CHANGELOG.md'), Content: '# log' }, dir)
          .decision,
        'deny',
      )
      assert.equal(
        runEditGuard(
          'write_file',
          { Path: pkgPath, Content: JSON.stringify({ name: 'demo', version: '0.2.0' }) },
          dir,
        ).decision,
        'deny',
      )
      assert.equal(
        runEditGuard(
          'write_file',
          {
            Path: pkgPath,
            Content: JSON.stringify({ name: 'demo', version: '0.1.0', private: true }),
          },
          dir,
        ).decision,
        'allow',
      )
    })
  })

  it('blocks Sparkles icons, custom motion imports, and plaintext secrets', () => {
    assert.equal(
      runEditGuard('write_file', {
        Path: 'apps/web/src/components/Hero.tsx',
        Content: 'import { Sparkles } from "lucide-react"\nexport const H = () => <Sparkles />',
      }).decision,
      'deny',
    )
    assert.equal(
      runEditGuard('write_file', {
        Path: 'apps/web/src/components/Box.tsx',
        Content: "import { motion } from 'framer-motion'\nexport const B = () => <motion.div />",
      }).decision,
      'deny',
    )
    const fakeSecret = ['ghp', 'A'.repeat(24)].join('_')
    assert.equal(
      runEditGuard('write_file', {
        Path: 'apps/api/src/config.ts',
        Content: `export const token = "${fakeSecret}"\n`,
      }).decision,
      'deny',
    )
  })

  it('enforces Conventional Commits and Refs #N -> Closes #N parity in safety-guard', () => {
    withTempDir((dir) => {
      execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['config', 'user.email', 'test@example.com'], {
        cwd: dir,
        stdio: 'ignore',
      })
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['checkout', '-B', 'staging'], { cwd: dir, stdio: 'ignore' })
      writeFileSync(join(dir, 'README.md'), '# init\n', 'utf8')
      execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: dir, stdio: 'ignore' })

      execFileSync('git', ['checkout', '-B', 'feat/parity'], { cwd: dir, stdio: 'ignore' })
      assert.equal(runSafetyGuard('git commit -m "wip stuff"', dir).decision, 'deny')

      writeFileSync(join(dir, 'a.txt'), 'a\n', 'utf8')
      execFileSync('git', ['add', 'a.txt'], { cwd: dir, stdio: 'ignore' })
      execFileSync('git', ['commit', '-m', 'feat: add a', '-m', 'Refs #77'], {
        cwd: dir,
        stdio: 'ignore',
      })

      const missingClose = runSafetyGuard(
        'gh pr create --base staging --head feat/parity --title "feat" --body "Closes #99"',
        dir,
      )
      assert.equal(missingClose.decision, 'deny')
      assert.match(missingClose.reason, /#77/)

      const withClose = runSafetyGuard(
        'gh pr create --base staging --head feat/parity --title "feat" --body "Closes #77"',
        dir,
      )
      assert.equal(withClose.decision, 'allow')
    })
  })

  it('requires ALL latest verification commands to pass and checks ui:capture when requested', () => {
    const mixedEntries = [
      { type: 'USER_INPUT', content: 'run tests' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm run test:docs"' } }],
      },
      { type: 'GENERIC', status: 'DONE', exit_code: 0, content: 'pass' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm run test:plugin"' } }],
      },
      { type: 'GENERIC', status: 'ERROR', exit_code: 1, content: 'fail' },
    ]
    const status = getVerificationStatusInTurn(mixedEntries)
    assert.equal(status.ran, true)
    assert.equal(status.allLatestPassed, false)

    const blocked = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['plugin/hooks/edit-guard.mjs'],
        transcriptEntries: mixedEntries,
        lastAssistantText: 'All tests pass with zero errors.',
      },
    )
    assert.equal(blocked.decision, 'continue')
    assert.match(blocked.reason, /test:plugin/)

    withTempDir((dir) => {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ scripts: { 'ui:capture': 'node scripts/capture-ui.mjs' } }),
        'utf8',
      )
      const missingCapture = evaluateStop(
        {
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          cwd: dir,
          lastUserInput: 'Please take screenshots using ui:capture',
        },
        {
          changedFiles: [],
          transcriptEntries: [],
          lastAssistantText: 'Done.',
        },
      )
      assert.equal(missingCapture.decision, 'continue')
      assert.match(missingCapture.reason, /ui:capture/)
    })
  })

  it('recognizes backgrounded gh pr merge completions in analyzeStagingPrTurn', () => {
    const entries = [
      { type: 'USER_INPUT', content: 'merge it' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base staging --head feat/a --title t --body b"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/339',
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr merge 339 --squash --delete-branch"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'RUNNING',
        content: 'Tool is running as a background task with task id: conv/task-646',
      },
      {
        type: 'SYSTEM_MESSAGE',
        content:
          'sender=conv/task-646 content=Task finished with result:\nCommand exited with code 0.\nSquashed and merged pull request KangAbbad/fullstack-mvp-kit#339',
      },
    ]
    const analysis = analyzeStagingPrTurn(entries)
    assert.deepEqual(analysis.unmergedStagingPrs, [])
    assert.equal(analysis.mergedStagingCount, 1)
  })
})
