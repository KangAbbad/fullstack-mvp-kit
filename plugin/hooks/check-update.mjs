#!/usr/bin/env node

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyNoisyThresholdAutoTune } from '../scripts/jev-shadow-analytics.mjs'
import { readSetupConfig, resolveTypesafeApiKey } from '../scripts/secret-store.mjs'

const DEFAULT_MANIFEST_URL =
  'https://raw.githubusercontent.com/KangAbbad/fullstack-mvp-kit/main/plugin/plugin.json'
const DEFAULT_SUCCESS_TTL_MS = 86_400_000
const MAX_FAILURE_TTL_MS = 3_600_000
const DEFAULT_TIMEOUT_MS = 1500

function parseSemver(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().replace(/^v/i, '')
  const match = trimmed.match(
    /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/,
  )
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

function compareSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return null

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1

  const aPre = pa.prerelease
  const bPre = pb.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1

  const len = Math.max(aPre.length, bPre.length)
  for (let i = 0; i < len; i += 1) {
    const ai = aPre[i]
    const bi = bPre[i]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    if (ai === bi) continue

    const aNum = /^\d+$/.test(ai)
    const bNum = /^\d+$/.test(bi)
    if (aNum && bNum) {
      const na = Number(ai)
      const nb = Number(bi)
      return na < nb ? -1 : 1
    }
    if (aNum !== bNum) {
      return aNum ? -1 : 1
    }
    return ai < bi ? -1 : 1
  }

  return 0
}

function isSymlinkInstall(pluginRoot) {
  if (process.env.FULLSTACK_MVP_UPDATE_CHECK_ALLOW_SYMLINK === '1') {
    return false
  }

  try {
    if (process.env.PLUGIN_ROOT && lstatSync(process.env.PLUGIN_ROOT).isSymbolicLink()) {
      return true
    }
  } catch {
    // Ignore stat errors on PLUGIN_ROOT
  }

  try {
    const globalInstallPath = join(homedir(), '.gemini', 'config', 'plugins', 'fullstack-mvp-kit')
    if (lstatSync(globalInstallPath).isSymbolicLink()) {
      if (realpathSync(globalInstallPath) === realpathSync(pluginRoot)) {
        return true
      }
    }
  } catch {
    // Ignore missing global install path
  }

  return false
}

function resolveCachePath() {
  if (process.env.FULLSTACK_MVP_UPDATE_CACHE_FILE) {
    return process.env.FULLSTACK_MVP_UPDATE_CACHE_FILE
  }
  if (process.env.PLUGIN_DATA) {
    return join(process.env.PLUGIN_DATA, 'update-check.json')
  }
  return join(homedir(), '.cache', 'fullstack-mvp-kit', 'update-check.json')
}

function readCache(cachePath) {
  try {
    if (!existsSync(cachePath)) return null
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8'))
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // Ignore malformed cache
  }
  return null
}

function writeCache(cachePath, data) {
  try {
    mkdirSync(dirname(cachePath), { recursive: true })
    writeFileSync(cachePath, JSON.stringify(data, null, 2), 'utf8')
  } catch {
    // Ignore cache write errors
  }
}

async function fetchLatestVersion(manifestUrl, timeoutMs) {
  const res = await fetch(manifestUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`)
  }
  const manifest = await res.json()
  const version = typeof manifest?.version === 'string' ? manifest.version.trim() : ''
  if (!parseSemver(version)) {
    throw new Error('Invalid version in remote manifest')
  }
  return version
}

async function collectJevHealthNotice(dataDir, now) {
  if (!dataDir) return null
  const result = applyNoisyThresholdAutoTune({ dataDir, now })
  const { report, adjustments } = result
  const hasFindings =
    adjustments.length > 0 ||
    report.readyCount > 0 ||
    report.noisyCount > 0 ||
    report.highUnknownCount > 0
  if (!hasFindings) return null

  const cachePath = join(dataDir, 'jev-health-notice-cache.json')
  const cache = readCache(cachePath)
  const age = cache && typeof cache.shownAt === 'number' ? now - cache.shownAt : Infinity
  if (adjustments.length === 0 && age < DEFAULT_SUCCESS_TTL_MS && age >= 0) {
    return null
  }
  writeCache(cachePath, { shownAt: now })

  const parts = []
  if (adjustments.length > 0) {
    const summary = adjustments
      .map((a) => `${a.rubricId}: ${a.from.toFixed(2)} -> ${a.to.toFixed(2)}`)
      .join(', ')
    parts.push(`Auto-raised noisy Jev threshold(s) in judgment-tuning.json (${summary}).`)
  }
  if (report.readyCount > 0) {
    parts.push(`${report.readyCount} rubric(s) reached >=25 valid samples and are ready for calibration.`)
  }
  if (report.noisyCount > 0) {
    parts.push(`${report.noisyCount} rubric(s) exceed 40% trigger rate (likely false positives).`)
  }
  if (report.highUnknownCount > 0) {
    parts.push(`${report.highUnknownCount} rubric(s) exceed 20% UNKNOWN rate.`)
  }
  parts.push(
    'Do not ask the user to remember this: run `node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/jev-shadow-analytics.mjs --json` during maintenance and report concisely.',
  )
  return {
    systemMessage: {
      systemMessage: `[jev-shadow-analytics] ${parts.join(' ')}`,
      metadata: { source: 'fullstack-mvp-kit-jev-health' },
    },
  }
}

async function main() {
  if (
    process.env.CI === 'true' ||
    process.env.CI === '1'
  ) {
    return
  }

  const now = Date.now()
  const injectedSteps = []

  // Local zero-network Jev shadow analytics & upward-only noisy threshold tuning
  // runs even on symlink installs so local dev gets automatic telemetry too.
  if (process.env.PLUGIN_DATA && process.env.FULLSTACK_MVP_NO_JEV_AUTOTUNE !== '1') {
    const jevNotice = await collectJevHealthNotice(process.env.PLUGIN_DATA, now)
    if (jevNotice) injectedSteps.push(jevNotice)
  }

  if (process.env.FULLSTACK_MVP_NO_UPDATE_CHECK === '1') {
    if (injectedSteps.length > 0) {
      console.log(JSON.stringify({ injectSteps: injectedSteps }))
    }
    return
  }

  const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  if (isSymlinkInstall(pluginRoot)) {
    if (injectedSteps.length > 0) {
      console.log(JSON.stringify({ injectSteps: injectedSteps }))
    }
    return
  }

  let installedVersion = ''
  try {
    const localManifest = JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8'))
    installedVersion =
      typeof localManifest?.version === 'string' ? localManifest.version.trim() : ''
  } catch {
    if (injectedSteps.length > 0) {
      console.log(JSON.stringify({ injectSteps: injectedSteps }))
    }
    return
  }
  if (!parseSemver(installedVersion)) {
    if (injectedSteps.length > 0) {
      console.log(JSON.stringify({ injectSteps: injectedSteps }))
    }
    return
  }

  const parsedTtl = Number(process.env.FULLSTACK_MVP_UPDATE_CHECK_TTL_MS)
  const successTtl =
    process.env.FULLSTACK_MVP_UPDATE_CHECK_TTL_MS !== undefined &&
    Number.isFinite(parsedTtl) &&
    parsedTtl >= 0
      ? parsedTtl
      : DEFAULT_SUCCESS_TTL_MS
  const failureTtl = Math.min(successTtl, MAX_FAILURE_TTL_MS)

  const parsedTimeout = Number(process.env.FULLSTACK_MVP_UPDATE_CHECK_TIMEOUT_MS)
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS

  const cachePath = resolveCachePath()
  const cache = readCache(cachePath)

  let latestVersion = typeof cache?.latestVersion === 'string' ? cache.latestVersion : null
  let useCache = false

  if (cache && typeof cache.checkedAt === 'number') {
    const age = now - cache.checkedAt
    if (age >= 0) {
      if (cache.ok === true && age < successTtl) {
        useCache = true
      } else if (cache.ok === false && age < failureTtl) {
        useCache = true
      }
    }
  }

  if (!useCache) {
    const manifestUrl = process.env.FULLSTACK_MVP_UPDATE_MANIFEST_URL || DEFAULT_MANIFEST_URL
    try {
      latestVersion = await fetchLatestVersion(manifestUrl, timeoutMs)
      writeCache(cachePath, { checkedAt: now, latestVersion, ok: true })
    } catch {
      writeCache(cachePath, {
        checkedAt: now,
        latestVersion: latestVersion ?? null,
        ok: false,
      })
    }
  }

  if (latestVersion && compareSemver(installedVersion, latestVersion) === -1) {
    injectedSteps.push({
      systemMessage: {
        systemMessage: `Plugin update available: fullstack-mvp-kit v${installedVersion} -> v${latestVersion}. Mention this briefly once at the start of your reply with the update command \`agy plugin uninstall fullstack-mvp-kit && agy plugin install https://github.com/KangAbbad/fullstack-mvp-kit/tree/main/plugin\`. Do not run the update automatically unless the user asks.`,
        metadata: { source: 'fullstack-mvp-kit-update-notifier' },
      },
    })
  }

  // Gentle 24h-throttled onboarding nudge for new users when PLUGIN_DATA is active
  if (
    process.env.PLUGIN_DATA &&
    process.env.FULLSTACK_MVP_NO_SETUP_REMINDER !== '1'
  ) {
    const keyInfo = resolveTypesafeApiKey({ dataDir: process.env.PLUGIN_DATA })
    const setupCfg = readSetupConfig(process.env.PLUGIN_DATA)
    if (keyInfo.source === 'unset' && !setupCfg.dismissJevReminder) {
      const reminderCachePath = join(process.env.PLUGIN_DATA, 'setup-reminder-cache.json')
      const reminderCache = readCache(reminderCachePath)
      const reminderAge =
        reminderCache && typeof reminderCache.shownAt === 'number'
          ? now - reminderCache.shownAt
          : Infinity
      if (reminderAge >= DEFAULT_SUCCESS_TTL_MS || reminderAge < 0) {
        writeCache(reminderCachePath, { shownAt: now })
        injectedSteps.push({
          systemMessage: {
            systemMessage:
              'Optional setup: TYPESAFE_API_KEY for Jev shadow evaluation is not configured yet. Mention briefly once that the user can open **Fullstack MVP Kit Setup** in the Antigravity sidebar (or dismiss this reminder inside the wizard).',
            metadata: { source: 'fullstack-mvp-kit-setup-reminder' },
          },
        })
      }
    }
  }

  if (injectedSteps.length > 0) {
    console.log(JSON.stringify({ injectSteps: injectedSteps }))
  }
}

try {
  await main()
} catch {
  // Always fail silent so SessionStart never blocks a session
}
