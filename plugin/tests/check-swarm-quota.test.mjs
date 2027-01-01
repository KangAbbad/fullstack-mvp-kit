import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import {
  formatQuotaSummaryText,
  parseAgyUsagePayload,
  runAgyUsage,
  summarizeQuotaPlan,
} from '../scripts/check-swarm-quota.mjs'

function makePayload({
  geminiWeekly = 0.85,
  gemini5h = 0.9,
  claudeWeekly = 0.7,
  claude5h = 0.8,
  claude5hDisabled = false,
} = {}) {
  return {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            description: 'Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen',
            buckets: [
              {
                id: 'gemini-weekly',
                window: 'weekly',
                remaining_fraction: geminiWeekly,
                reset_time: '2026-12-13T05:16:05Z',
              },
              {
                id: 'gemini-5h',
                window: '5h',
                remaining_fraction: gemini5h,
                reset_time: '2026-12-07T12:21:58Z',
              },
            ],
          },
          {
            name: 'Claude and GPT models',
            description: 'Claude Opus 5.5, Claude Sonnet 5.5',
            buckets: [
              {
                id: '3p-weekly',
                window: 'weekly',
                remaining_fraction: claudeWeekly,
                reset_time: '2026-12-12T03:40:03Z',
              },
              {
                id: '3p-5h',
                window: '5h',
                disabled: claude5hDisabled,
                remaining_fraction: claude5h,
                reset_time: claude5hDisabled ? undefined : '2026-12-07T12:21:58Z',
              },
            ],
          },
        ],
      },
    },
  }
}

describe('check-swarm-quota', () => {
  it('marks weekly-exhausted pool with disabled 5h bucket as unavailable', () => {
    const payload = makePayload({
      geminiWeekly: 0.432,
      gemini5h: 0.738,
      claudeWeekly: 0,
      claude5h: 1,
      claude5hDisabled: true,
    })

    const summary = summarizeQuotaPlan(parseAgyUsagePayload(payload))
    assert.equal(summary.ok, true)
    assert.equal(summary.needsManualWeeklyQuestion, false)
    assert.equal(summary.dualPoolEligible, false)
    assert.equal(summary.recommendedPrimaryPool, 'gemini')
    assert.equal(summary.recommendedZone, 'Caution')

    const gemini = summary.pools.find((p) => p.key === 'gemini')
    const claude = summary.pools.find((p) => p.key === 'claude_gpt')
    assert.equal(gemini.available, true)
    assert.equal(gemini.weeklyPct, 43)
    assert.equal(gemini.fiveHourPct, 74)
    assert.equal(gemini.maxConcurrentWorkers, 2)

    assert.equal(claude.available, false)
    assert.equal(claude.effectivePct, 0)
    assert.equal(claude.maxConcurrentWorkers, 0)
    assert.equal(claude.exhaustedReason, 'weekly_exhausted')
  })

  it('enables dual-pool routing when both pools are Safe', () => {
    const payload = makePayload({
      geminiWeekly: 0.85,
      gemini5h: 0.9,
      claudeWeekly: 0.7,
      claude5h: 0.8,
    })

    const summary = summarizeQuotaPlan(parseAgyUsagePayload(payload))
    assert.equal(summary.ok, true)
    assert.equal(summary.recommendedZone, 'Safe')
    assert.equal(summary.dualPoolEligible, true)

    const gemini = summary.pools.find((p) => p.key === 'gemini')
    const claude = summary.pools.find((p) => p.key === 'claude_gpt')
    assert.equal(gemini.maxConcurrentWorkers, 3)
    assert.equal(claude.maxConcurrentWorkers, 2)
  })

  it('applies <= 30% throttle and <= 15% hard-stop thresholds', () => {
    const throttled = summarizeQuotaPlan(
      parseAgyUsagePayload(
        makePayload({
          geminiWeekly: 0.6,
          gemini5h: 0.25,
          claudeWeekly: 0.5,
          claude5h: 0.12,
        }),
      ),
    )

    const gemini = throttled.pools.find((p) => p.key === 'gemini')
    const claude = throttled.pools.find((p) => p.key === 'claude_gpt')
    assert.equal(gemini.zone, 'Critical')
    assert.equal(gemini.maxConcurrentWorkers, 1)
    assert.equal(claude.available, false)
    assert.equal(claude.maxConcurrentWorkers, 0)
  })

  it('marks both pools Critical and primary pool null when both are exhausted', () => {
    const payload = makePayload({
      geminiWeekly: 0,
      gemini5h: 0.9,
      claudeWeekly: 0,
      claude5h: 1,
      claude5hDisabled: true,
    })

    const summary = summarizeQuotaPlan(parseAgyUsagePayload(payload))
    assert.equal(summary.ok, true)
    assert.equal(summary.recommendedZone, 'Critical')
    assert.equal(summary.recommendedPrimaryPool, null)
    assert.equal(summary.dualPoolEligible, false)
    assert.ok(summary.pools.every((p) => p.maxConcurrentWorkers === 0))
  })

  it('falls back gracefully when agy binary fails or returns invalid JSON', () => {
    const missing = runAgyUsage({
      agyBin: '/nonexistent/agy',
      execFileSyncImpl: () => {
        const err = new Error('spawn /nonexistent/agy ENOENT')
        err.code = 'ENOENT'
        throw err
      },
    })
    assert.equal(missing.ok, false)
    assert.equal(missing.needsManualWeeklyQuestion, true)

    const badJson = runAgyUsage({
      agyBin: 'agy',
      execFileSyncImpl: () => 'not-json',
    })
    assert.equal(badJson.ok, false)
    assert.equal(badJson.needsManualWeeklyQuestion, true)
  })

  it('renders a compact Markdown table in formatQuotaSummaryText', () => {
    const summary = summarizeQuotaPlan(
      parseAgyUsagePayload(
        makePayload({
          geminiWeekly: 0.43,
          gemini5h: 0.74,
          claudeWeekly: 0,
          claude5h: 1,
          claude5hDisabled: true,
        }),
      ),
    )

    const text = formatQuotaSummaryText(summary)
    assert.match(text, /\| Pool \| Weekly % \| 5h % \| Zone \| Max Workers \| Next Reset \|/)
    assert.match(text, /Gemini Models \| 43% \| 74% \| Caution \| 2/)
    assert.match(text, /Claude and GPT models \| 0% \| disabled \| Critical \| 0/)
  })

  it('runs CLI main() when invoked through a symlink path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fmk-quota-sym-'))
    try {
      const target = resolve(import.meta.dirname, '../scripts/check-swarm-quota.mjs')
      const link = join(dir, 'check-swarm-quota.mjs')
      symlinkSync(target, link)
      const out = execFileSync(process.execPath, [link, '--input', join(dir, 'missing.json'), '--json'], {
        encoding: 'utf8',
      })
      const parsed = JSON.parse(out)
      assert.equal(parsed.ok, false)
      assert.match(parsed.error, /Failed to read --input file/)
    } catch (err) {
      // Non-zero exit code is expected for missing --input, stdout must still contain JSON.
      const out = String(err?.stdout ?? '')
      assert.ok(out.trim().length > 0, 'symlink invocation must not exit silently')
      const parsed = JSON.parse(out)
      assert.equal(parsed.ok, false)
      assert.match(parsed.error, /Failed to read --input file/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
