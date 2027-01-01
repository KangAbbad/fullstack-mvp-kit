import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { applyJevEscalation, runJevStopShadow } from '../hooks/stop-guard.mjs'
import { handleRpcMessage } from '../mcp/setup-server.mjs'
import {
  maskApiKey,
  readPluginSecrets,
  readSetupConfig,
  resolveTypesafeApiKey,
  writePluginSecrets,
  writeSetupConfig,
} from '../scripts/secret-store.mjs'

const PLUGIN_ROOT = resolve(import.meta.dirname, '..')
const CHECK_UPDATE = join(PLUGIN_ROOT, 'hooks', 'check-update.mjs')

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'fmk-wizard-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('secret-store.mjs', () => {
  it('writes secrets with mode 0600 and masks keys safely', () => {
    withTempDir((dir) => {
      const secretVal = 'ts_example_key_1234567890'
      const filePath = writePluginSecrets(dir, { TYPESAFE_API_KEY: secretVal })
      assert.ok(existsSync(filePath))
      if (process.platform !== 'win32') {
        const mode = statSync(filePath).mode & 0o777
        assert.equal(mode, 0o600, `expected 0600 permissions, got ${mode.toString(8)}`)
      }
      assert.equal(readPluginSecrets(dir).TYPESAFE_API_KEY, secretVal)
      assert.equal(maskApiKey(secretVal), 'ts_...7890')
      assert.equal(maskApiKey('short'), '****')
      assert.equal(maskApiKey(''), '')
    })
  })

  it('resolves env first, then plugin_data fallback, then unset', () => {
    withTempDir((dir) => {
      assert.deepEqual(resolveTypesafeApiKey({ dataDir: dir, env: {} }), {
        apiKey: '',
        source: 'unset',
        masked: '',
      })

      writePluginSecrets(dir, { TYPESAFE_API_KEY: 'ts_stored_99998888' })
      assert.deepEqual(resolveTypesafeApiKey({ dataDir: dir, env: {} }), {
        apiKey: 'ts_stored_99998888',
        source: 'plugin_data',
        masked: 'ts_...8888',
      })

      assert.deepEqual(
        resolveTypesafeApiKey({ dataDir: dir, env: { TYPESAFE_API_KEY: 'ts_env_11112222' } }),
        {
          apiKey: 'ts_env_11112222',
          source: 'env',
          masked: 'ts_...2222',
        },
      )
    })
  })
})

describe('mcp/setup-server.mjs JSON-RPC protocol', () => {
  it('exposes initialize, entrypoints, app-only visibility, and valid HTML resource', async () => {
    const init = await handleRpcMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' },
    })
    assert.ok(init.result.capabilities.tools)
    assert.ok(init.result.capabilities.resources)
    assert.equal(init.result.serverInfo.name, 'fullstack-mvp-kit-setup')

    const toolsRes = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = toolsRes.result.tools
    const openTool = tools.find((t) => t.name === 'open_setup_wizard')
    assert.ok(openTool)
    assert.equal(openTool._meta.ui.resourceUri, 'ui://fullstack-mvp-kit/setup-wizard.html')
    const entrypointTypes = openTool._meta['com.google.antigravity/ui'].entrypoints.map(
      (e) => e.type,
    )
    assert.ok(entrypointTypes.includes('global'))
    assert.ok(entrypointTypes.includes('aux_pane'))

    for (const appTool of tools.filter((t) => t.name.startsWith('app_'))) {
      assert.deepEqual(
        appTool._meta.ui.visibility,
        ['app'],
        `${appTool.name} must be app-only`,
      )
    }

    const resRead = await handleRpcMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'resources/read',
      params: { uri: 'ui://fullstack-mvp-kit/setup-wizard.html' },
    })
    const doc = resRead.result.contents[0]
    assert.equal(doc.mimeType, 'text/html;profile=mcp-app')
    assert.ok(doc.text.includes('<title>Fullstack MVP Kit Setup</title>'))
    assert.ok(Buffer.byteLength(doc.text, 'utf8') < 10 * 1024 * 1024)
    assert.doesNotMatch(doc.text, /<script[^>]+src=/i, 'must remain self-contained without CDN')
    assert.doesNotMatch(doc.text, /<link[^>]+rel=["']stylesheet["']/i)
  })

  it('supports save -> status -> test -> delete roundtrip without leaking raw API key', async () => {
    const rawKey = 'ts_secret_roundtrip_5678'
    const dir = mkdtempSync(join(tmpdir(), 'fmk-rpc-'))
    try {
      const saveRes = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'app_save_api_key', arguments: { apiKey: rawKey } },
        },
        { dataDir: dir, env: {} },
      )
      assert.equal(saveRes.result.structuredContent.configured, true)
      assert.equal(saveRes.result.structuredContent.source, 'plugin_data')
      assert.equal(saveRes.result.structuredContent.maskedKey, 'ts_...5678')
      assert.doesNotMatch(JSON.stringify(saveRes), new RegExp(rawKey))

      const statusRes = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'open_setup_wizard', arguments: {} },
        },
        { dataDir: dir, env: {} },
      )
      assert.equal(statusRes.result.structuredContent.configured, true)
      assert.doesNotMatch(JSON.stringify(statusRes), new RegExp(rawKey))

      const testOk = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'app_test_jev', arguments: {} },
        },
        {
          dataDir: dir,
          env: {},
          fetchImpl: async () => ({
            status: 200,
            text: async () =>
              JSON.stringify({
                model: 'jev-test',
                answers: { setup_connectivity_check: { type: 'noul', noul: 0.99 } },
                usage: { input_tokens: 10, output_tokens: 2 },
              }),
          }),
        },
      )
      assert.equal(testOk.result.structuredContent.ok, true)
      assert.equal(testOk.result.structuredContent.status, 'PASS')
      assert.equal(testOk.result.structuredContent.model, 'jev-test')

      const remindRes = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'app_set_reminder', arguments: { dismiss: true } },
        },
        { dataDir: dir, env: {} },
      )
      assert.equal(remindRes.result.structuredContent.dismissJevReminder, true)
      assert.equal(remindRes.result.structuredContent.jevMode, 'shadow')

      const modeRes = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 40,
          method: 'tools/call',
          params: { name: 'app_set_jev_mode', arguments: { mode: 'escalate' } },
        },
        { dataDir: dir, env: {} },
      )
      assert.equal(modeRes.result.structuredContent.jevMode, 'escalate')
      assert.equal(modeRes.result.structuredContent.dismissJevReminder, true)
      assert.equal(readSetupConfig(dir).jevMode, 'escalate')
      assert.equal(readSetupConfig(dir).dismissJevReminder, true)

      const delRes = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'app_delete_api_key', arguments: {} },
        },
        { dataDir: dir, env: {} },
      )
      assert.equal(delRes.result.structuredContent.configured, false)
      assert.equal(delRes.result.structuredContent.source, 'unset')

      const testUnset = await handleRpcMessage(
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: { name: 'app_test_jev', arguments: {} },
        },
        { dataDir: dir, env: {} },
      )
      assert.equal(testUnset.result.structuredContent.ok, false)
      assert.equal(testUnset.result.structuredContent.status, 'UNKNOWN')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('responds to stdio initialize through symlink and minimal GUI PATH launcher', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fmk-stdio-'))
    try {
      const linkRoot = join(dir, 'linked-plugin')
      symlinkSync(PLUGIN_ROOT, linkRoot)
      const initMsg = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })}\n`

      const runStdio = (cmd, args, env) =>
        new Promise((resolveRun, rejectRun) => {
          const child = spawn(cmd, args, { env })
          let stdout = ''
          let stderr = ''
          child.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf8')
          })
          child.stderr.on('data', (chunk) => {
            stderr += chunk.toString('utf8')
          })
          child.on('error', rejectRun)
          child.on('close', (status) => resolveRun({ status, stdout, stderr }))
          child.stdin.end(initMsg)
        })

      // 1. Direct node invocation through a symlinked plugin root
      const symlinkRes = await runStdio(
        process.execPath,
        [join(linkRoot, 'mcp', 'setup-server.mjs'), `--data-dir=${join(dir, 'data')}`],
        process.env,
      )
      assert.equal(symlinkRes.status, 0, symlinkRes.stderr)
      const symlinkParsed = JSON.parse(symlinkRes.stdout.trim())
      assert.equal(symlinkParsed.result.serverInfo.name, 'fullstack-mvp-kit-setup')

      // 2. Launcher script under minimal GUI PATH (with symlinked plugin root)
      const launcherRes = await runStdio(
        '/bin/sh',
        [join(linkRoot, 'mcp', 'run-setup-server.sh'), `--data-dir=${join(dir, 'data')}`],
        {
          HOME: process.env.HOME || '',
          PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        },
      )
      assert.equal(launcherRes.status, 0, launcherRes.stderr)
      const launcherParsed = JSON.parse(launcherRes.stdout.trim())
      assert.equal(launcherParsed.result.serverInfo.name, 'fullstack-mvp-kit-setup')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('logs Jev Stop shadow evaluations to JSONL with explicit UNKNOWN and one-way escalate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fmk-jev-stop-'))
    try {
      // 1. Missing key -> logs explicit UNKNOWN and never blocks
      const missingRes = await runJevStopShadow({
        dataDir: dir,
        env: {},
        changedFiles: ['plugin/hooks/stop-guard.mjs'],
        lastAssistantText: 'Updated stop hook.',
      })
      assert.ok(missingRes)
      assert.equal(missingRes.credentialMode, 'unset')
      assert.ok(missingRes.records.every((r) => r.status === 'UNKNOWN'))
      assert.deepEqual(applyJevEscalation({}, missingRes), {})

      // 2. Shadow mode + FAIL verdict -> logs FAIL, never escalates Stop
      const secretVal = 'ts_stop_shadow_9999'
      writePluginSecrets(dir, { TYPESAFE_API_KEY: secretVal })
      writeSetupConfig(dir, { jevMode: 'shadow' })
      const shadowFail = await runJevStopShadow({
        dataDir: dir,
        env: {},
        changedFiles: ['plugin/hooks/stop-guard.mjs'],
        lastAssistantText: 'Done.',
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}'))
          const q = body?.questions ?? {}
          const answers = {}
          for (const k of Object.keys(q)) {
            answers[k] = { type: 'noul', noul: 0.95 }
          }
          return {
            status: 200,
            text: async () =>
              JSON.stringify({ model: 'jev-test', answers, usage: { input_tokens: 10, output_tokens: 2 } }),
          }
        },
      })
      assert.equal(shadowFail.jevMode, 'shadow')
      assert.equal(shadowFail.credentialMode, 'plugin_data')
      assert.ok(shadowFail.failedRubrics.length > 0)
      assert.deepEqual(applyJevEscalation({}, shadowFail), {})

      // 3. Escalate mode + FAIL verdict -> one-way allow -> continue
      writeSetupConfig(dir, { jevMode: 'escalate' })
      const escFail = await runJevStopShadow({
        dataDir: dir,
        env: {},
        changedFiles: ['plugin/hooks/stop-guard.mjs'],
        lastAssistantText: 'Done.',
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}'))
          const answers = {}
          for (const k of Object.keys(body?.questions ?? {})) {
            answers[k] = { type: 'noul', noul: 0.98 }
          }
          return {
            status: 200,
            text: async () =>
              JSON.stringify({ model: 'jev-test', answers, usage: { input_tokens: 10, output_tokens: 2 } }),
          }
        },
      })
      const escalated = applyJevEscalation({}, escFail)
      assert.equal(escalated.decision, 'continue')
      assert.match(escalated.reason, /Jev runtime judge escalated/)

      // 4. Existing continue decision is NEVER downgraded even on PASS
      const passExisting = { decision: 'continue', reason: 'Deterministic guard block.' }
      assert.equal(
        applyJevEscalation(passExisting, { jevMode: 'escalate', failedRubrics: [] }),
        passExisting,
      )

      // 5. JSONL never contains raw secret and logs numeric probability score (not null)
      const logContent = readFileSync(join(dir, 'judgment-shadow.jsonl'), 'utf8')
      assert.doesNotMatch(logContent, new RegExp(secretVal))
      const parsedLines = logContent.trim().split('\n').map((l) => JSON.parse(l))
      assert.ok(parsedLines.length >= 3)
      const scoredFailLines = parsedLines.filter((l) => l.status === 'FAIL')
      assert.ok(scoredFailLines.length >= 2)
      for (const entry of scoredFailLines) {
        assert.equal(typeof entry.score, 'number')
        assert.ok(entry.score === 0.95 || entry.score === 0.98, `unexpected score: ${entry.score}`)
      }

      // 6. Runs rubrics concurrently under shared budgetMs deadline (< 8s stop-guard timeout)
      const startedAt = Date.now()
      const timedOut = await runJevStopShadow({
        dataDir: dir,
        env: {},
        changedFiles: ['plugin/hooks/stop-guard.mjs'],
        lastAssistantText: 'Done.',
        timeoutMs: 2500,
        budgetMs: 80,
        fetchImpl: (_url, { signal }) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () => rej(signal.reason))
          }),
      })
      const elapsedMs = Date.now() - startedAt
      assert.ok(elapsedMs < 500, `expected concurrent budget cap, took ${elapsedMs}ms`)
      assert.ok(timedOut.records.every((r) => r.status === 'UNKNOWN'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('hooks/check-update.mjs new-user Jev setup reminder', () => {
  it('emits a 24h-throttled reminder when PLUGIN_DATA is set and no key exists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fmk-remind-'))
    try {
      const run = () =>
        new Promise((resolveRun, rejectRun) => {
          const child = spawn(process.execPath, [CHECK_UPDATE], {
            env: {
              ...process.env,
              CI: '',
              TYPESAFE_API_KEY: '',
              PLUGIN_DATA: dir,
              FULLSTACK_MVP_NO_UPDATE_CHECK: '',
              FULLSTACK_MVP_NO_SETUP_REMINDER: '',
              FULLSTACK_MVP_UPDATE_CHECK_ALLOW_SYMLINK: '1',
              FULLSTACK_MVP_UPDATE_MANIFEST_URL: 'http://127.0.0.1:1/plugin.json',
              FULLSTACK_MVP_UPDATE_CHECK_TIMEOUT_MS: '150',
              FULLSTACK_MVP_UPDATE_CACHE_FILE: join(dir, 'update-cache.json'),
            },
          })
          let stdout = ''
          child.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf8')
          })
          child.on('error', rejectRun)
          child.on('close', (status) => resolveRun({ status, stdout }))
        })

      const first = await run()
      assert.equal(first.status, 0)
      const parsed = JSON.parse(first.stdout.trim())
      assert.equal(parsed.injectSteps.length, 1)
      assert.match(parsed.injectSteps[0].systemMessage.systemMessage, /Fullstack MVP Kit Setup/)

      const second = await run()
      assert.equal(second.status, 0)
      assert.equal(second.stdout.trim(), '', 'second run inside 24h must stay quiet')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
