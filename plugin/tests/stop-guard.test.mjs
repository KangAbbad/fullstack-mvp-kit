import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { analyzeStagingPrTurn, evaluateStop, getChangedFiles } from '../hooks/stop-guard.mjs'

describe('hooks/stop-guard.mjs', () => {
  it('forces continuation when apps/web/src/ changed without a 3-step UAT checklist', () => {
    const res = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx'],
        lastAssistantText: 'Sudah selesai memperbarui halaman orders.',
      },
    )
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /User Acceptance Checklist/i)
  })

  it('allows stop when apps/web/src/ changed and response includes a 3-step UAT checklist', () => {
    const res = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx'],
        lastAssistantText: [
          'Halaman orders siap dicoba.',
          '',
          'User Acceptance Checklist:',
          '1. Buka halaman Orders di browser.',
          '2. Klik tombol Tambah Pesanan dan isi form.',
          '3. Pastikan pesanan baru muncul di daftar.',
        ].join('\n'),
      },
    )
    assert.deepEqual(res, {})
  })

  it('forces continuation when core architecture files changed without ADR evaluation', () => {
    const res = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/api/src/db/schema.ts'],
        lastAssistantText: 'Schema diperbarui.',
      },
    )
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /ADR/i)
  })

  it('allows stop when core architecture changed alongside docs/adr/ or ADR reference', () => {
    const withAdrFile = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/api/src/db/schema.ts', 'docs/adr/0009-orders.md'],
        lastAssistantText: 'Schema dan ADR sudah dicatat.',
      },
    )
    assert.deepEqual(withAdrFile, {})

    const withAdrMention = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/api/src/middleware/auth.ts'],
        lastAssistantText: 'Middleware auth disesuaikan sambil mempertahankan invariant ADR 0003.',
      },
    )
    assert.deepEqual(withAdrMention, {})
  })

  it('always allows stop when continuationActive is true or terminationReason is not NO_TOOL_CALL', () => {
    const alreadyContinued = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: true },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx', 'apps/api/src/db/schema.ts'],
        lastAssistantText: 'Belum ada checklist maupun ADR.',
      },
    )
    assert.deepEqual(alreadyContinued, {})

    const errored = evaluateStop(
      { terminationReason: 'ERROR', continuationActive: false },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx'],
        lastAssistantText: '',
      },
    )
    assert.deepEqual(errored, {})
  })

  it('degrades safely in non-git, missing, or non-template greenfield projects', () => {
    const nonGitDir = mkdtempSync(join(tmpdir(), 'fmk-stop-nongit-'))
    try {
      assert.deepEqual(getChangedFiles(nonGitDir), [])
      assert.deepEqual(getChangedFiles(join(nonGitDir, 'missing')), [])
      assert.deepEqual(getChangedFiles(''), [])
    } finally {
      rmSync(nonGitDir, { recursive: true, force: true })
    }

    const greenfieldRes = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['src/index.ts', 'backend/app.py', 'README.md'],
        lastAssistantText: 'Updated server entrypoint and README.',
      },
    )
    assert.deepEqual(greenfieldRes, {})
  })

  it('blocks stopping after opening a staging PR with no CI watch or merge (PR #317 replay)', () => {
    const transcriptEntries = [
      { type: 'USER_INPUT', content: 'opsi a' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'update_steps',
            args: { steps: '[]' },
          },
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify(
                'GH_TOKEN="$(gh auth token -h github.com -u KangAbbad)" gh pr create --repo KangAbbad/fullstack-mvp-kit --base staging --head fix/example --title "fix: test"',
              ),
            },
          },
        ],
      },
      { type: 'GENERIC', status: 'DONE', content: 'OK' },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'Command exited with code 0.\nhttps://github.com/KangAbbad/fullstack-mvp-kit/pull/317',
      },
    ]

    const res = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: true,
        lastUserInput: 'opsi a',
      },
      {
        changedFiles: [],
        lastAssistantText: 'PR #317 sudah dibuka. Beri tahu jika ingin saya pantau atau merge.',
        currentBranch: 'fix/example',
        transcriptEntries,
      },
    )
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /#317/)
    assert.match(res.reason, /gh pr checks/)
  })

  it('allows stopping while gh pr checks --watch is running in the background (fullyIdle: false)', () => {
    const transcriptEntries = [
      { type: 'USER_INPUT', content: 'lanjutkan' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base staging --head feat/a --title test"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/319',
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr checks 319 --watch --fail-fast"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'RUNNING',
        content: 'Tool is running as a background task with task id: conv/task-87',
      },
    ]

    const res = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: false,
        lastUserInput: 'lanjutkan',
      },
      { changedFiles: [], currentBranch: 'feat/a', transcriptEntries },
    )
    assert.deepEqual(res, {})
  })

  it('allows stopping when background CI watch fails so the agent can report the failure', () => {
    const transcriptEntries = [
      { type: 'USER_INPUT', content: 'lanjutkan' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base staging --head feat/fail --title test"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/321',
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr checks 321 --watch --fail-fast"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'RUNNING',
        content: 'Tool is running as a background task with task id: conv/task-99',
      },
      {
        type: 'SYSTEM_MESSAGE',
        content: 'sender=conv/task-99 priority=HIGH content=Task finished. Command exited with code 1.',
      },
    ]

    const res = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: true,
        lastUserInput: 'lanjutkan',
      },
      { changedFiles: [], currentBranch: 'feat/fail', transcriptEntries },
    )
    assert.deepEqual(res, {})
  })

  it('enforces post-merge cleanup when merged staging PR leaves repo on feature branch', () => {
    const transcriptEntries = [
      { type: 'USER_INPUT', content: 'lanjutkan' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base staging --head feat/cleanup --title test"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/322',
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr merge 322 --squash --delete-branch"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'Squashed and merged pull request KangAbbad/fullstack-mvp-kit#322',
      },
    ]

    const stillOnFeature = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: true,
        lastUserInput: 'lanjutkan',
      },
      { changedFiles: [], currentBranch: 'feat/cleanup', transcriptEntries },
    )
    assert.equal(stillOnFeature.decision, 'continue')
    assert.match(stillOnFeature.reason, /post-merge cleanup/i)

    const onStaging = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: true,
        lastUserInput: 'lanjutkan',
      },
      { changedFiles: [], currentBranch: 'staging', transcriptEntries },
    )
    assert.deepEqual(onStaging, {})
  })

  it('ignores draft PRs, main PRs, grep mentions, heredoc bodies, and manual-review requests', () => {
    const nonStagingEntries = [
      { type: 'USER_INPUT', content: 'buat PR' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base main --head staging --title release"' },
          },
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base staging --draft --head feat/wip --title wip"' },
          },
          {
            name: 'run_command',
            args: { CommandLine: '"grep -rn \\"gh pr create --base staging\\" plugin/"' },
          },
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify(
                "cat <<'EOF'\ngh pr create --base staging --title fake\nEOF",
              ),
            },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/400',
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/401',
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/402',
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/403',
      },
    ]

    assert.deepEqual(analyzeStagingPrTurn(nonStagingEntries), {
      unmergedStagingPrs: [],
      mergedStagingCount: 0,
    })

    const optOutEntries = [
      { type: 'USER_INPUT', content: 'Buka PR saja, jangan merge dulu untuk review manual' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base staging --head feat/x --title x"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/404',
      },
    ]

    const optOutRes = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: true,
        lastUserInput: 'Buka PR saja, jangan merge dulu untuk review manual',
      },
      { changedFiles: [], currentBranch: 'feat/x', transcriptEntries: optOutEntries },
    )
    assert.deepEqual(optOutRes, {})
  })
})
