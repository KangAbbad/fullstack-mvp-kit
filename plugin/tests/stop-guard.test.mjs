import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  analyzeMissingAskQuestion,
  analyzeProdReleaseTurn,
  analyzeStagingPrTurn,
  evaluateStop,
  getChangedFiles,
  hasAnsweredAskQuestionAfterStopBlock,
} from '../hooks/stop-guard.mjs'

describe('hooks/stop-guard.mjs', () => {
  it('forces continuation when apps/web/src/ changed without agent-owned verification', () => {
    const res = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx'],
        lastAssistantText: 'Sudah selesai memperbarui halaman orders.',
      },
    )
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /agent-owned verification|User Acceptance Checklist/i)
  })

  it('forces continuation when agent assigns a manual User Acceptance Checklist without user asking', () => {
    const res = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false, lastUserInput: 'perbarui UI orders' },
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
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /Do NOT assign a manual User Acceptance Checklist/i)
  })

  it('allows stop when apps/web/src/ changed and agent verified via tests, browser subagent, or honest blocker', () => {
    const withBrowser = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx'],
        lastAssistantText: 'Halaman orders sudah saya verifikasi langsung di browser desktop dan mobile.',
        transcriptEntries: [
          { type: 'USER_INPUT', content: 'perbarui orders' },
          {
            type: 'PLANNER_RESPONSE',
            tool_calls: [{ name: 'invoke_subagent', args: { TypeName: 'browser' } }],
          },
        ],
      },
    )
    assert.deepEqual(withBrowser, {})

    const withBlocker = evaluateStop(
      { terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      {
        changedFiles: ['apps/web/src/routes/orders.tsx'],
        lastAssistantText: 'Server lokal belum dapat diverifikasi karena environment unavailable.',
      },
    )
    assert.deepEqual(withBlocker, {})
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

  it('blocks stopping when a prod release leaves a green release-please or sync PR open, including transient UNKNOWN', () => {
    const entries = [
      { type: 'USER_INPUT', content: 'rilis ke prod' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr create --base main --head staging --title release"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'https://github.com/KangAbbad/fullstack-mvp-kit/pull/349',
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr merge 349 --repo KangAbbad/fullstack-mvp-kit --merge"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'Merged pull request KangAbbad/fullstack-mvp-kit#349',
      },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine:
                '"gh pr view 343 --repo KangAbbad/fullstack-mvp-kit --json number,title,headRefName,state,mergeStateStatus"',
            },
          },
          {
            name: 'run_command',
            args: {
              CommandLine: '"gh pr list --repo KangAbbad/fullstack-mvp-kit --state open"',
            },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content:
          '{"number":343,"title":"chore(main): release 0.2.6-beta.2","headRefName":"release-please--branches--main","state":"OPEN","mergeStateStatus":"UNKNOWN"}',
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: '#355  chore: sync main into staging  chore/sync-main-to-staging  OPEN',
      },
    ]

    const analysis = analyzeProdReleaseTurn(entries, 'rilis ke prod')
    assert.equal(analysis.promotedMain, true)
    assert.deepEqual(analysis.unmergedBotPrs, [
      { pr: '343', kind: 'release-please' },
      { pr: '355', kind: 'sync-main-to-staging' },
    ])

    const stopRes = evaluateStop(
      {
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        fullyIdle: true,
        lastUserInput: 'rilis ke prod',
      },
      { changedFiles: [], currentBranch: 'staging', transcriptEntries: entries },
    )
    assert.equal(stopRes.decision, 'continue')
    assert.match(stopRes.reason, /#343 \(release-please\)/)
    assert.match(stopRes.reason, /#355 \(sync-main-to-staging\)/)
    assert.match(stopRes.reason, /UNKNOWN/)
  })

  it('allows stopping after prod release bot PR is merged, conflicted, failed CI, or opted out', () => {
    const mergedEntries = [
      { type: 'USER_INPUT', content: 'rilis ke prod' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine:
                '"gh pr view 343 --repo KangAbbad/fullstack-mvp-kit --json number,title,headRefName,state,mergeStateStatus"',
            },
          },
          {
            name: 'run_command',
            args: {
              CommandLine: '"gh pr merge 343 --repo KangAbbad/fullstack-mvp-kit --squash"',
            },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content:
          '{"number":343,"title":"chore(main): release 0.2.6-beta.2","headRefName":"release-please--branches--main","state":"OPEN","mergeStateStatus":"CLEAN"}',
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content: 'Squashed and merged pull request KangAbbad/fullstack-mvp-kit#343',
      },
    ]
    assert.deepEqual(
      evaluateStop(
        {
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          fullyIdle: true,
          lastUserInput: 'rilis ke prod',
        },
        { changedFiles: [], currentBranch: 'staging', transcriptEntries: mergedEntries },
      ),
      {},
    )

    const dirtyEntries = [
      { type: 'USER_INPUT', content: 'rilis ke prod' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr view 343 --json number,title,state,mergeStateStatus"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content:
          '{"number":343,"title":"chore(main): release 0.2.6-beta.2","state":"OPEN","mergeStateStatus":"DIRTY"}',
      },
    ]
    assert.deepEqual(analyzeProdReleaseTurn(dirtyEntries, 'rilis ke prod').unmergedBotPrs, [])

    const failedCiEntries = [
      { type: 'USER_INPUT', content: 'rilis ke prod' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine:
                '"gh pr view 343 --json number,title,state,statusCheckRollup"',
            },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content:
          '{"number":343,"title":"chore(main): release 0.2.6-beta.2","state":"OPEN","statusCheckRollup":[{"name":"CI","conclusion":"FAILURE"}]}',
      },
    ]
    assert.deepEqual(analyzeProdReleaseTurn(failedCiEntries, 'rilis ke prod').unmergedBotPrs, [])

    const optOutEntries = [
      { type: 'USER_INPUT', content: 'rilis ke prod tapi jangan merge release PR dulu' },
      {
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: '"gh pr view 343 --json number,title,state,mergeStateStatus"' },
          },
        ],
      },
      {
        type: 'GENERIC',
        status: 'DONE',
        exit_code: 0,
        content:
          '{"number":343,"title":"chore(main): release 0.2.6-beta.2","state":"OPEN","mergeStateStatus":"CLEAN"}',
      },
    ]
    assert.deepEqual(
      evaluateStop(
        {
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          fullyIdle: true,
          lastUserInput: 'rilis ke prod tapi jangan merge release PR dulu',
        },
        { changedFiles: [], currentBranch: 'staging', transcriptEntries: optOutEntries },
      ),
      {},
    )
  })
})

describe('stop-guard Check 7: missing ask_question', () => {
  const payload = { terminationReason: 'NO_TOOL_CALL', continuationActive: false }
  const user = { type: 'USER_INPUT', content: 'lanjut' }
  const asst = (content, tool_calls = []) => ({ type: 'PLANNER_RESPONSE', role: 'assistant', content, tool_calls })
  const run = (entries, p = payload) =>
    evaluateStop(p, { changedFiles: [], transcriptEntries: entries })
  const quotaCall = {
    name: 'run_command',
    args: { CommandLine: 'node plugin/scripts/check-swarm-quota.mjs --json' },
  }
  const swarmWait = 'Kuota zona Caution. Mohon konfirmasi kebijakan model agar worker swarm dapat dimulai.'

  it('continues on Indonesian dangling prose', () => {
    const entries = [user, asst('Silakan konfirmasi pilihan Anda di bawah pada popup konfirmasi.')]
    assert.equal(analyzeMissingAskQuestion(entries).kind, 'dangling-prose')
    const res = run(entries)
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /ask_question/)
    assert.match(res.reason, /\(Recommended\)/)
  })

  it('continues on English dangling prose', () => {
    const entries = [user, asst('Please choose your preferred options below before I proceed.')]
    assert.equal(analyzeMissingAskQuestion(entries).kind, 'dangling-prose')
    assert.equal(run(entries).decision, 'continue')
  })

  it('continues on colon-ending confirmation prompt', () => {
    const entries = [user, asst('Silakan konfirmasi:')]
    assert.equal(analyzeMissingAskQuestion(entries).kind, 'dangling-colon')
    assert.equal(run(entries).decision, 'continue')
  })

  it('allows confirmation prose when ask_question is in tool_calls', () => {
    const entries = [
      user,
      asst('Silakan konfirmasi pilihan Anda di bawah.', [{ name: 'ask_question', args: {} }]),
    ]
    assert.deepEqual(analyzeMissingAskQuestion(entries), { missing: false, kind: null })
    assert.deepEqual(run(entries), {})
  })

  it('allows confirmation colon followed by inline numbered options', () => {
    const entries = [user, asst('Silakan konfirmasi:\n1. Opsi A\n2. Opsi B')]
    assert.equal(analyzeMissingAskQuestion(entries).missing, false)
    assert.deepEqual(run(entries), {})
  })

  it('does not loop when continuationActive is true', () => {
    const entries = [user, asst('Silakan konfirmasi pilihan Anda di bawah.')]
    assert.deepEqual(run(entries, { ...payload, continuationActive: true }), {})
  })

  it('continues on a second dangling confirmation after an answered ask_question', () => {
    const entries = [
      user,
      asst('', [{ name: 'ask_question', args: {} }]),
      { type: 'GENERIC', status: 'DONE', content: 'answered' },
      asst('Mohon konfirmasi pilihan lanjutan di bawah ini.'),
    ]
    assert.equal(analyzeMissingAskQuestion(entries).kind, 'dangling-prose')
    assert.equal(run(entries).decision, 'continue')
  })

  it('continues on /swarm pre-flight without ask_question or swarm add', () => {
    const entries = [
      { type: 'USER_INPUT', content: '/swarm redesign dialog' },
      asst('', [quotaCall]),
      { type: 'GENERIC', status: 'DONE', exit_code: 0, content: '{"ok":true}' },
      asst(swarmWait),
    ]
    assert.equal(analyzeMissingAskQuestion(entries).kind, 'swarm-preflight')
    assert.equal(run(entries).decision, 'continue')
  })

  it('allows /swarm pre-flight after ask_question already ran (cancelled)', () => {
    const entries = [
      { type: 'USER_INPUT', content: '/swarm redesign dialog' },
      asst('', [quotaCall]),
      asst('', [{ name: 'ask_question', args: {} }]),
      { type: 'GENERIC', status: 'DONE', content: 'user cancelled' },
      asst(swarmWait),
    ]
    assert.deepEqual(analyzeMissingAskQuestion(entries), { missing: false, kind: null })
    assert.deepEqual(run(entries), {})
  })

  it('allows /swarm pre-flight after swarm add', () => {
    const entries = [
      { type: 'USER_INPUT', content: '/swarm redesign dialog' },
      asst('', [quotaCall]),
      asst('', [{ name: 'swarm', args: { action: 'add' } }]),
      asst(swarmWait),
    ]
    assert.deepEqual(analyzeMissingAskQuestion(entries), { missing: false, kind: null })
    assert.deepEqual(run(entries), {})
  })

  it('catches dangling colon prompt even when continuationActive is true after an answered ask_question', () => {
    const entries = [
      user,
      asst('Silakan pilih langkah berikutnya.'),
      {
        type: 'SYSTEM_MESSAGE',
        content: 'Stop hook blocked termination: Missing `ask_question` tool call (dangling-prose).',
      },
      asst('', [{ name: 'ask_question', args: {} }]),
      { type: 'GENERIC', status: 'DONE', content: 'A1: (Recommended) Lanjut' },
      asst('Silakan pilih cara melanjutkan:'),
    ]
    assert.equal(hasAnsweredAskQuestionAfterStopBlock(entries), true)
    const res = run(entries, { ...payload, continuationActive: true })
    assert.equal(res.decision, 'continue')
    assert.match(res.reason, /dangling-colon/)
  })

  it('still catches swarm-preflight when an unrelated ask_question ran before check-swarm-quota.mjs', () => {
    const entries = [
      { type: 'USER_INPUT', content: '/swarm redesign dialog' },
      asst('', [{ name: 'ask_question', args: {} }]),
      { type: 'GENERIC', status: 'DONE', content: 'A1: Koordinasikan dengan /swarm' },
      asst('', [quotaCall]),
      { type: 'GENERIC', status: 'DONE', exit_code: 0, content: '{"ok":true}' },
      asst(swarmWait),
    ]
    assert.equal(analyzeMissingAskQuestion(entries).kind, 'swarm-preflight')
    assert.equal(run(entries).decision, 'continue')
  })

  it('requires ui:capture on visual verification or short video request only when ui:capture exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fmk-stop-visual-'))
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'ui:capture': 'node cap.mjs' } }))
      const res = evaluateStop(
        {
          cwd: dir,
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          lastUserInput: 'tolong tambahkan verifikasi visual atau video singkat hasil pekerjaan',
        },
        { changedFiles: [], transcriptEntries: [user, asst('Selesai.')] },
      )
      assert.equal(res.decision, 'continue')
      assert.match(res.reason, /ui:capture/)

      const nonVisual = evaluateStop(
        {
          cwd: dir,
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          lastUserInput: 'perbaiki helper pure backend saja',
        },
        { changedFiles: ['apps/api/src/utils.ts'], transcriptEntries: [user, asst('Selesai.')] },
      )
      assert.deepEqual(nonVisual, {})
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
