#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ZONE_PRIORITY = {
  Safe: 3,
  Caution: 2,
  Critical: 1,
}

function toPoolKey(name) {
  if (/gemini/i.test(name)) return 'gemini'
  if (/claude|gpt/i.test(name)) return 'claude_gpt'
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
}

function computePoolCap(key, zone, fiveHourPct, weeklyPct) {
  if (fiveHourPct <= 15 || weeklyPct <= 10) return 0

  let cap = 1
  if (key === 'gemini') {
    cap = zone === 'Safe' ? 3 : zone === 'Caution' ? 2 : 1
  } else if (key === 'claude_gpt') {
    cap = zone === 'Safe' || zone === 'Caution' ? 2 : 1
  } else {
    cap = zone === 'Safe' ? 2 : 1
  }

  if (fiveHourPct <= 30) {
    cap = Math.min(cap, 2)
  }

  return cap
}

function normalizePool(group) {
  const name = String(group?.name ?? 'Unknown Pool')
  const key = toPoolKey(name)
  const buckets = Array.isArray(group?.buckets) ? group.buckets : []
  const weeklyBucket = buckets.find((b) => b?.window === 'weekly')
  const fiveHourBucket = buckets.find((b) => b?.window === '5h')

  const weeklyFraction = Number(weeklyBucket?.remaining_fraction ?? 0)
  const weeklyPct = Math.round(weeklyFraction * 100)
  const weeklyResetTime = weeklyBucket?.reset_time ?? null
  const weeklyDisabled = Boolean(weeklyBucket?.disabled)

  const fiveHourDisabled = Boolean(fiveHourBucket?.disabled)
  const fiveHourFraction = fiveHourDisabled ? 0 : Number(fiveHourBucket?.remaining_fraction ?? 0)
  const fiveHourPct = fiveHourDisabled ? 0 : Math.round(fiveHourFraction * 100)
  const fiveHourResetTime = fiveHourBucket?.reset_time ?? null

  const hasWeeklyBucket = Boolean(weeklyBucket)

  if (weeklyDisabled || fiveHourDisabled || weeklyPct <= 0 || fiveHourPct <= 0) {
    return {
      key,
      name,
      description: String(group?.description ?? ''),
      hasWeeklyBucket,
      weeklyPct,
      weeklyFraction,
      weeklyResetTime,
      weeklyDisabled,
      fiveHourPct,
      fiveHourFraction,
      fiveHourResetTime,
      fiveHourDisabled,
      available: false,
      effectivePct: 0,
      zone: 'Critical',
      maxConcurrentWorkers: 0,
      exhaustedReason:
        weeklyPct <= 0 || fiveHourDisabled ? 'weekly_exhausted' : 'five_hour_exhausted',
    }
  }

  const effectivePct = Math.min(weeklyPct, fiveHourPct)
  let zone = 'Caution'
  if (fiveHourPct >= 75 && weeklyPct >= 50) {
    zone = 'Safe'
  } else if (fiveHourPct < 35 || weeklyPct < 20) {
    zone = 'Critical'
  }

  const maxConcurrentWorkers = computePoolCap(key, zone, fiveHourPct, weeklyPct)

  return {
    key,
    name,
    description: String(group?.description ?? ''),
    hasWeeklyBucket,
    weeklyPct,
    weeklyFraction,
    weeklyResetTime,
    weeklyDisabled,
    fiveHourPct,
    fiveHourFraction,
    fiveHourResetTime,
    fiveHourDisabled,
    available: maxConcurrentWorkers > 0,
    effectivePct,
    zone,
    maxConcurrentWorkers,
    exhaustedReason: maxConcurrentWorkers === 0 ? 'hard_stop_threshold' : null,
  }
}

export function parseAgyUsagePayload(rawJson) {
  let payload = rawJson
  if (typeof rawJson === 'string') {
    try {
      payload = JSON.parse(rawJson)
    } catch (err) {
      return { ok: false, reason: `Invalid JSON from agy usage: ${err.message}` }
    }
  }

  const groups = payload?.command?.data?.groups
  if (!Array.isArray(groups) || groups.length === 0) {
    return { ok: false, reason: 'Missing command.data.groups in agy usage payload' }
  }

  const pools = groups.map(normalizePool)
  return {
    ok: true,
    pools,
  }
}

function getEarliestResetTime(pools) {
  const times = pools
    .flatMap((p) => [p.fiveHourResetTime, p.weeklyResetTime])
    .filter((t) => typeof t === 'string' && t.length > 0)
    .sort()
  return times[0] ?? null
}

export function summarizeQuotaPlan(parsed) {
  if (!parsed?.ok || !Array.isArray(parsed.pools)) {
    return {
      ok: false,
      needsManualWeeklyQuestion: true,
      error: parsed?.reason ?? parsed?.error ?? 'Unable to parse quota usage',
      pools: [],
      recommendedZone: 'Caution',
      dualPoolEligible: false,
      recommendedPrimaryPool: null,
      recommendedRouting:
        'Live agy usage check failed; ask the user for Weekly Limit status as fallback.',
    }
  }

  const pools = parsed.pools
  const hasAnyWeekly = pools.some((p) => p.hasWeeklyBucket)
  const availablePools = pools.filter((p) => p.available)

  let recommendedZone = 'Critical'
  if (availablePools.length > 0) {
    recommendedZone = availablePools
      .map((p) => p.zone)
      .sort((a, b) => (ZONE_PRIORITY[b] ?? 0) - (ZONE_PRIORITY[a] ?? 0))[0]
  }

  const gemini = pools.find((p) => p.key === 'gemini')
  const claude = pools.find((p) => p.key === 'claude_gpt')

  const dualPoolEligible = Boolean(
    gemini?.available &&
      claude?.available &&
      gemini.effectivePct >= 30 &&
      claude.effectivePct >= 30 &&
      gemini.fiveHourPct >= 35 &&
      gemini.weeklyPct >= 20 &&
      claude.fiveHourPct >= 35 &&
      claude.weeklyPct >= 20,
  )

  const sortedAvailable = [...availablePools].sort((a, b) => {
    if (b.effectivePct !== a.effectivePct) return b.effectivePct - a.effectivePct
    if (a.key === 'gemini') return -1
    if (b.key === 'gemini') return 1
    return 0
  })

  const recommendedPrimaryPool = sortedAvailable[0]?.key ?? null

  let recommendedRouting
  if (availablePools.length === 0) {
    const earliest = getEarliestResetTime(pools)
    recommendedRouting = earliest
      ? `All pools exhausted or below hard-stop threshold. Pause until earliest reset (${earliest}).`
      : 'All pools exhausted or below hard-stop threshold. Pause until quota resets.'
  } else if (dualPoolEligible) {
    recommendedRouting = `Dual-Pool Split eligible: Gemini (max ${gemini.maxConcurrentWorkers} workers) + Claude/GPT (max ${claude.maxConcurrentWorkers} workers).`
  } else {
    const primary = sortedAvailable[0]
    recommendedRouting = `Single-Pool (${primary.name}): max ${primary.maxConcurrentWorkers} concurrent worker(s) in ${primary.zone} zone.`
  }

  return {
    ok: true,
    needsManualWeeklyQuestion: !hasAnyWeekly,
    pools,
    recommendedZone,
    dualPoolEligible,
    recommendedPrimaryPool,
    recommendedRouting,
  }
}

export function formatQuotaSummaryText(summary) {
  if (!summary?.ok) {
    return `Quota check unavailable: ${summary?.error ?? 'unknown error'}`
  }

  const lines = [
    '| Pool | Weekly % | 5h % | Zone | Max Workers | Next Reset |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
  ]

  for (const pool of summary.pools) {
    const weeklyLabel = `${pool.weeklyPct}%`
    const fiveHourLabel = pool.fiveHourDisabled ? 'disabled' : `${pool.fiveHourPct}%`
    const resetLabel = pool.fiveHourDisabled
      ? (pool.weeklyResetTime ?? '—')
      : (pool.fiveHourResetTime ?? pool.weeklyResetTime ?? '—')
    lines.push(
      `| ${pool.name} | ${weeklyLabel} | ${fiveHourLabel} | ${pool.zone} | ${pool.maxConcurrentWorkers} | ${resetLabel} |`,
    )
  }

  lines.push('')
  lines.push(`Recommendation: ${summary.recommendedRouting}`)
  return lines.join('\n')
}

function resolveAgyBin(agyBin) {
  if (agyBin) return agyBin
  if (process.env.AGY_BIN) return process.env.AGY_BIN
  const localBin = join(homedir(), '.local', 'bin', 'agy')
  if (existsSync(localBin)) return localBin
  return 'agy'
}

export function runAgyUsage({ agyBin, execFileSyncImpl = execFileSync } = {}) {
  const bin = resolveAgyBin(agyBin)
  try {
    const stdout = execFileSyncImpl(bin, ['usage', '--json'], {
      encoding: 'utf8',
      timeout: 15000,
    })
    const parsed = parseAgyUsagePayload(stdout)
    return summarizeQuotaPlan(parsed)
  } catch (err) {
    return {
      ok: false,
      needsManualWeeklyQuestion: true,
      error: String(err?.message ?? err),
      pools: [],
      recommendedZone: 'Caution',
      dualPoolEligible: false,
      recommendedPrimaryPool: null,
      recommendedRouting:
        'Live agy usage check failed; ask the user for Weekly Limit status as fallback.',
    }
  }
}

function parseCliArgs(argv) {
  const args = { json: false, input: null }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--json') {
      args.json = true
    } else if (token === '--input' && i + 1 < argv.length) {
      args.input = argv[i + 1]
      i += 1
    }
  }
  return args
}

function main() {
  const { json, input } = parseCliArgs(process.argv.slice(2))
  let summary

  if (input) {
    try {
      const raw = readFileSync(input, 'utf8')
      summary = summarizeQuotaPlan(parseAgyUsagePayload(raw))
    } catch (err) {
      summary = {
        ok: false,
        needsManualWeeklyQuestion: true,
        error: `Failed to read --input file: ${err.message}`,
        pools: [],
      }
    }
  } else {
    summary = runAgyUsage()
  }

  if (json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    console.log(formatQuotaSummaryText(summary))
  }

  process.exitCode = summary.ok ? 0 : 1
}

function isMainModule() {
  if (!process.argv[1]) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
}

if (isMainModule()) {
  main()
}
