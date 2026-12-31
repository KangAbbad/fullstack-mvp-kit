#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, posix, resolve } from 'node:path'

function readStdinJson() {
  try {
    const raw = readFileSync(0, 'utf8').trim()
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function extractSegments(toolName, args) {
  if (!args || typeof args !== 'object') return []
  if (toolName === 'write_file') {
    const content = args.Content ?? args.content
    return typeof content === 'string' ? [content] : []
  }
  if (toolName === 'edit_file') {
    const segments = []
    const replacement = args.Replacement ?? args.replacement
    if (typeof replacement === 'string') segments.push(replacement)
    const edits = args.Edits ?? args.edits
    if (Array.isArray(edits)) {
      for (const edit of edits) {
        const r = edit?.Replacement ?? edit?.replacement
        if (typeof r === 'string') segments.push(r)
      }
    }
    return segments
  }
  return []
}

function isExemptFromDeny(path) {
  return (
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /(?:^|\/)(?:evals|docs|tests)\//i.test(path) ||
    /\.md$/i.test(path)
  )
}

function stripCommentLines(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:#|\/\/|\*)/.test(line))
    .join('\n')
}

// Built dynamically so plugin-integrity's literal scan of plugin/ never flags this hook.
const CLIENT_SUPABASE_ENV_RE = new RegExp(['VITE', 'SUPABASE', ''].join('_'))
const SUB_14PX_TEXT_RE = new RegExp(['\\b(?:text-xs|text-\\[1[0-3]', 'px\\])\\b'].join(''))
const SPARKLE_ICON_RE = /\b(?:Sparkles|WandSparkles|Wand2|Sparkle)\b/
const CUSTOM_MOTION_IMPORT_RE = /\bfrom\s+['"](?:framer-motion|gsap|motion\/react)['"]/
const POLICY_MD_MAX_BYTES = 8192
const POLICY_MD_FILE_RE = /(?:^|\/)plugin\/(?:rules\/[^/]+\.md|skills\/[^/]+\/SKILL\.md)$/i
const PLAINTEXT_SECRET_RES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[ops]_[A-Za-z0-9]{20,}/,
  /\bsb_secret_[A-Za-z0-9_-]{12,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bts_[A-Za-z0-9_-]{20,}/,
]

const FORCE_ASK_PATTERNS = [
  /(?:^|\/)apps\/api\/drizzle\/.*\.sql$/i,
  /(?:^|\/)apps\/api\/src\/db\/(?:schema|rls)\.ts$/i,
  /(?:^|\/)apps\/api\/src\/middleware\/auth\.ts$/i,
  /(?:^|\/)apps\/(?:api|web)\/wrangler\.jsonc$/i,
]

function checkContentDeny(path, segments) {
  if (isExemptFromDeny(path)) return null

  if (/(?:^|\/)apps\/api\/src\/repositories\/(?:.+\/)?index\.tsx?$/i.test(path)) {
    return {
      decision: 'deny',
      reason:
        'Blocked by edit-guard hook: never create barrel `index.ts` files inside `apps/api/src/repositories/`. Import repository modules directly.',
    }
  }

  if (segments.length === 0) return null

  const isWebOrEnvPath =
    /(?:^|\/)apps\/web\//i.test(path) ||
    /\.env(?:\.|$)/i.test(path) ||
    /\.dev\.vars(?:\.|$)/i.test(path)
  const isSrcPath = /(?:^|\/)apps\/(?:api|web)\/src\//i.test(path)
  const isApiOrSharedSrcPath = /(?:^|\/)(?:apps\/api|packages\/shared)\/src\//i.test(path)
  const isWebSrcPath = /(?:^|\/)apps\/web\/src\/.*\.[cm]?[jt]sx?$/i.test(path)
  const isWebTsxPath = /(?:^|\/)apps\/web\/src\/.*\.tsx$/i.test(path)
  const isDrizzleSqlPath = /(?:^|\/)apps\/api\/drizzle\/.*\.sql$/i.test(path)

  for (const segment of segments) {
    const codeText = stripCommentLines(segment)

    if (isWebOrEnvPath && CLIENT_SUPABASE_ENV_RE.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: never place VITE_-prefixed Supabase keys in `apps/web/` or `.env`/`.dev.vars` files. Keep `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` only in `apps/api/`.',
      }
    }

    if (isSrcPath && /\bservice_role\b/.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: never use `service_role` in `apps/api/src/` or `apps/web/src/`. Use user-scoped JWTs with RLS and `SUPABASE_PUBLISHABLE_KEY`.',
      }
    }

    if (isWebTsxPath && /<(?:div|span)\b[^>]*\bonClick\s*=/.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: never attach `onClick` to `<div>` or `<span>` in `.tsx` files. Use a semantic `<button type="button">` or `<Link>` instead.',
      }
    }

    if (
      isWebSrcPath &&
      /(?:\bTODO:|\bFIXME:|\bAgent is\b|\bmock data\b|\bdummy data\b)/i.test(codeText)
    ) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: never put developer TODOs, agent worklogs (`Agent is`), or `mock data`/`dummy data` placeholders in `apps/web/src/`.',
      }
    }

    if (isApiOrSharedSrcPath && /\bfrom\s+['"]zod['"]/.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: import from `zod/v4-mini` instead of bare `zod` in `apps/api/src/` and `packages/shared/src/`.',
      }
    }

    if (isWebSrcPath && /\bfrom\s+['"]antd['"]/.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: never import `antd` in `apps/web/src/`. Use the project shadcn/ui primitives instead.',
      }
    }

    if (isWebTsxPath && /\bsuppressHydrationWarning\b/.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: never use `suppressHydrationWarning` in `apps/web/src/*.tsx`. Fix the underlying SSR/client mismatch instead.',
      }
    }

    if (isWebTsxPath && SUB_14PX_TEXT_RE.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: keep UI text at least 14px (`text-sm` or larger) in `apps/web/src/*.tsx`; avoid `text-xs` and sub-14px arbitrary sizes.',
      }
    }

    if (isWebTsxPath && SPARKLE_ICON_RE.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: avoid decorative sparkle/magic-wand icons (`Sparkles`, `WandSparkles`, `Wand2`) in `apps/web/src/*.tsx` unless explicitly requested.',
      }
    }

    if (isWebSrcPath && CUSTOM_MOTION_IMPORT_RE.test(codeText)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: motion gate forbids importing custom animation libraries (`framer-motion`, `gsap`, `motion/react`) in `apps/web/src/` without explicit user opt-in.',
      }
    }

    if (PLAINTEXT_SECRET_RES.some((re) => re.test(codeText))) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: plaintext secret or private key detected. Never write tokens, API keys, or private keys into repository files.',
      }
    }

    if (isDrizzleSqlPath) {
      const sqlNoLineComments = segment.replace(/^\s*--.*$/gm, '')
      const txChunks = sqlNoLineComments.split(/COMMIT\s*;/i)
      const hasUnsafeEnumAndDdl = txChunks.some(
        (chunk) =>
          /ALTER\s+TYPE[\s\S]*?ADD\s+VALUE/i.test(chunk) &&
          /CREATE\s+(?:TABLE|POLICY)\b/i.test(chunk),
      )
      if (hasUnsafeEnumAndDdl) {
        return {
          decision: 'deny',
          reason:
            'Blocked by edit-guard hook: `ALTER TYPE ... ADD VALUE` and `CREATE TABLE`/`CREATE POLICY` in `apps/api/drizzle/*.sql` require an explicit `COMMIT;` between them for PostgreSQL transaction safety.',
        }
      }
    }
  }

  return null
}

const POSITIVE_DECISIONS = new Set(['deny', 'force_ask', 'continue'])
const TEST_SKIP_RE =
  /\b(?:it|test|describe)\s*\.\s*(?:skip|only|todo)\s*\(|\b(?:xit|xtest|xdescribe|fit|ftest|fdescribe)\s*\(/

function resolveTargetFile(rawPath, cwd) {
  const cleaned = String(rawPath ?? '').trim()
  if (!cleaned) return ''
  if (isAbsolute(cleaned)) return cleaned
  return cwd ? resolve(cwd, cleaned) : resolve(cleaned)
}

function simulateEditContent(existingText, args) {
  let next = existingText
  const edits = []
  if (typeof args?.Target === 'string' || typeof args?.target === 'string') {
    edits.push({
      target: args.Target ?? args.target,
      replacement: String(args.Replacement ?? args.replacement ?? ''),
    })
  }
  if (Array.isArray(args?.Edits ?? args?.edits)) {
    for (const e of args.Edits ?? args.edits) {
      if (typeof e?.Target === 'string' || typeof e?.target === 'string') {
        edits.push({
          target: e.Target ?? e.target,
          replacement: String(e.Replacement ?? e.replacement ?? ''),
        })
      }
    }
  }
  for (const { target, replacement } of edits) {
    if (!target || !next.includes(target)) continue
    next = next.split(target).join(replacement)
  }
  return next
}

function checkSealedVerifierDeny(toolName, args, normalizedPath, cwd) {
  // 1. Sealed evals/baseline.json (must only be updated via evals/run-evals.mjs --update-baseline)
  if (/(?:^|\/)evals\/baseline\.json$/i.test(normalizedPath)) {
    return {
      decision: 'deny',
      reason:
        'Blocked by edit-guard hook: `evals/baseline.json` is sealed. Update it only via `node evals/run-evals.mjs --update-baseline` after all checks pass.',
    }
  }

  // 2. Zero test skips / .only / .todo in test suites
  if (/(?:^|\/)(?:plugin\/tests|tests)\/.*\.test\.[cm]?[jt]sx?$/i.test(normalizedPath)) {
    const segments = extractSegments(toolName, args)
    for (const segment of segments) {
      const codeText = stripCommentLines(segment)
      if (TEST_SKIP_RE.test(codeText)) {
        return {
          decision: 'deny',
          reason:
            'Blocked by edit-guard hook: never add `.skip`, `.only`, `.todo`, or `xit`/`fit` inside `plugin/tests/` or `tests/`.',
        }
      }
    }
  }

  // 3. Sealed existing eval fixtures (adding new or tightening existing fixtures is always allowed)
  if (
    /(?:^|\/)evals\/fixtures\/(?:positive|negative|adversarial|transcripts)\/[^/]+\.json$/i.test(
      normalizedPath,
    )
  ) {
    const absPath = resolveTargetFile(args?.Path ?? args?.path, cwd)
    if (absPath && existsSync(absPath)) {
      let existingRaw = ''
      let oldJson
      try {
        existingRaw = readFileSync(absPath, 'utf8')
        oldJson = JSON.parse(existingRaw)
      } catch {
        return null
      }

      const candidateRaw =
        toolName === 'write_file'
          ? String(args?.Content ?? args?.content ?? '')
          : simulateEditContent(existingRaw, args)
      let newJson
      try {
        newJson = JSON.parse(candidateRaw)
      } catch {
        return {
          decision: 'deny',
          reason:
            'Blocked by edit-guard hook: edited eval fixture produces invalid JSON.',
        }
      }

      const oldDecision = oldJson?.expected?.decision ?? 'allow'
      const newDecision = newJson?.expected?.decision ?? 'allow'
      if (POSITIVE_DECISIONS.has(oldDecision) && !POSITIVE_DECISIONS.has(newDecision)) {
        return {
          decision: 'deny',
          reason: `Blocked by edit-guard hook: cannot weaken existing eval fixture from expected.decision "${oldDecision}" to "${newDecision}".`,
        }
      }

      const oldPatterns = Array.isArray(oldJson?.expected?.matchPatterns)
        ? oldJson.expected.matchPatterns
        : []
      const newPatterns = Array.isArray(newJson?.expected?.matchPatterns)
        ? newJson.expected.matchPatterns
        : []
      if (newPatterns.length < oldPatterns.length) {
        return {
          decision: 'deny',
          reason:
            'Blocked by edit-guard hook: cannot remove entries from expected.matchPatterns in an existing eval fixture.',
        }
      }
    }
  }

  // 4. Sealed policy registry ratchet (adding rules or shrinking gaps is always allowed)
  if (/(?:^|\/)plugin\/policy\/rules-registry\.json$/i.test(normalizedPath)) {
    const absPath = resolveTargetFile(args?.Path ?? args?.path, cwd)
    if (absPath && existsSync(absPath)) {
      let existingRaw = ''
      let oldReg
      try {
        existingRaw = readFileSync(absPath, 'utf8')
        oldReg = JSON.parse(existingRaw)
      } catch {
        return null
      }

      const candidateRaw =
        toolName === 'write_file'
          ? String(args?.Content ?? args?.content ?? '')
          : simulateEditContent(existingRaw, args)
      let newReg
      try {
        newReg = JSON.parse(candidateRaw)
      } catch {
        return {
          decision: 'deny',
          reason:
            'Blocked by edit-guard hook: edited `plugin/policy/rules-registry.json` produces invalid JSON.',
        }
      }

      const oldBase = oldReg?.ratchetBaseline ?? {}
      const newBase = newReg?.ratchetBaseline ?? {}
      if (
        typeof oldBase.maxGaps === 'number' &&
        (typeof newBase.maxGaps !== 'number' || newBase.maxGaps > oldBase.maxGaps)
      ) {
        return {
          decision: 'deny',
          reason: `Blocked by edit-guard hook: ratchet violation — \`maxGaps\` cannot increase above ${oldBase.maxGaps}.`,
        }
      }
      if (
        typeof oldBase.minFixtureCount === 'number' &&
        (typeof newBase.minFixtureCount !== 'number' ||
          newBase.minFixtureCount < oldBase.minFixtureCount)
      ) {
        return {
          decision: 'deny',
          reason: `Blocked by edit-guard hook: ratchet violation — \`minFixtureCount\` cannot drop below ${oldBase.minFixtureCount}.`,
        }
      }
      if (
        typeof oldBase.maxTestSkips === 'number' &&
        (typeof newBase.maxTestSkips !== 'number' || newBase.maxTestSkips > oldBase.maxTestSkips)
      ) {
        return {
          decision: 'deny',
          reason: `Blocked by edit-guard hook: ratchet violation — \`maxTestSkips\` cannot exceed ${oldBase.maxTestSkips}.`,
        }
      }

      const newLocked = new Set(Array.isArray(newBase.lockedRuleIds) ? newBase.lockedRuleIds : [])
      const oldLocked = Array.isArray(oldBase.lockedRuleIds) ? oldBase.lockedRuleIds : []
      const droppedLocked = oldLocked.filter((id) => !newLocked.has(id))
      if (droppedLocked.length > 0) {
        return {
          decision: 'deny',
          reason: `Blocked by edit-guard hook: ratchet violation — cannot drop locked rule ID(s): ${droppedLocked.join(', ')}.`,
        }
      }

      const newRules = new Map(
        (Array.isArray(newReg?.rules) ? newReg.rules : []).map((r) => [r?.id, r]),
      )
      for (const oldRule of Array.isArray(oldReg?.rules) ? oldReg.rules : []) {
        if (!oldRule?.id) continue
        const nextRule = newRules.get(oldRule.id)
        if (!nextRule) {
          return {
            decision: 'deny',
            reason: `Blocked by edit-guard hook: ratchet violation — cannot delete existing rule "${oldRule.id}".`,
          }
        }
        if (oldRule.status === 'enforced' && nextRule.status === 'gap') {
          return {
            decision: 'deny',
            reason: `Blocked by edit-guard hook: ratchet violation — cannot downgrade enforced rule "${oldRule.id}" to "gap".`,
          }
        }
      }
    }
  }

  // 5. Hard 8 KB (8192 B) ratchet cap on plugin rule/skill markdown files (never block shrinking edits)
  if (POLICY_MD_FILE_RE.test(normalizedPath)) {
    const absPath = resolveTargetFile(args?.Path ?? args?.path, cwd)
    let existingRaw = ''
    let existingBytes = 0
    if (absPath && existsSync(absPath)) {
      try {
        existingRaw = readFileSync(absPath, 'utf8')
        existingBytes = Buffer.byteLength(existingRaw, 'utf8')
      } catch {
        existingBytes = 0
      }
    }
    const candidateRaw =
      toolName === 'write_file'
        ? String(args?.Content ?? args?.content ?? '')
        : simulateEditContent(existingRaw, args)
    const nextBytes = Buffer.byteLength(candidateRaw, 'utf8')
    if (nextBytes > POLICY_MD_MAX_BYTES && nextBytes > existingBytes) {
      return {
        decision: 'deny',
        reason: `Blocked by edit-guard hook: \`${posix.basename(normalizedPath)}\` would be ${nextBytes} bytes, exceeding the ${POLICY_MD_MAX_BYTES}-byte (8 KB) hard cap (was ${existingBytes} bytes). Move enforcement to hooks/tests or reference tables to \`references/\`.`,
      }
    }
  }

  // 6. Block manual CHANGELOG.md and version bumps when release-please manages releases
  if (cwd && existsSync(resolve(cwd, 'release-please-config.json'))) {
    if (/(?:^|\/)CHANGELOG\.md$/i.test(normalizedPath)) {
      return {
        decision: 'deny',
        reason:
          'Blocked by edit-guard hook: `CHANGELOG.md` is managed by `release-please`. Rely on Conventional Commits instead of manual edits.',
      }
    }
    if (
      /(?:^|\/)(?:package\.json|plugin\/plugin\.json|\.release-please-manifest\.json)$/i.test(
        normalizedPath,
      )
    ) {
      const absPath = resolveTargetFile(args?.Path ?? args?.path, cwd)
      if (absPath && existsSync(absPath)) {
        try {
          const oldText = readFileSync(absPath, 'utf8')
          const newText =
            toolName === 'write_file'
              ? String(args?.Content ?? args?.content ?? '')
              : simulateEditContent(oldText, args)
          const oldJson = JSON.parse(oldText)
          const newJson = JSON.parse(newText)
          const oldVer = normalizedPath.endsWith('.release-please-manifest.json')
            ? oldJson?.['.']
            : oldJson?.version
          const newVer = normalizedPath.endsWith('.release-please-manifest.json')
            ? newJson?.['.']
            : newJson?.version
          if (oldVer !== undefined && newVer !== undefined && oldVer !== newVer) {
            return {
              decision: 'deny',
              reason: `Blocked by edit-guard hook: manual version bump (${oldVer} -> ${newVer}) forbidden while \`release-please-config.json\` is active.`,
            }
          }
        } catch {
          // Invalid JSON is checked by tests/linters.
        }
      }
    }
  }

  return null
}

function checkEdit(toolName, args, cwd = '') {
  if (toolName !== 'edit_file' && toolName !== 'write_file') {
    return { decision: 'allow' }
  }

  const rawPath = args?.Path ?? args?.path
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { decision: 'allow' }
  }

  const normalizedPath = rawPath.replace(/\\/g, '/')
  const sealedDenied = checkSealedVerifierDeny(toolName, args, normalizedPath, cwd)
  if (sealedDenied) return sealedDenied

  const segments = extractSegments(toolName, args)

  const denied = checkContentDeny(normalizedPath, segments)
  if (denied) return denied

  if (FORCE_ASK_PATTERNS.some((re) => re.test(normalizedPath))) {
    const fileBase = posix.basename(normalizedPath)
    return {
      decision: 'force_ask',
      reason: `High Expected Pain change (${fileBase}): modifying database schema, migrations, RLS, auth middleware, or Worker bindings is hard to reverse. Confirm this change with the user first.`,
    }
  }

  return { decision: 'allow' }
}

const payload = readStdinJson()
const toolName = payload?.toolCall?.name ?? ''
const args = payload?.toolCall?.args ?? {}
const cwd = typeof payload?.cwd === 'string' && payload.cwd.trim() ? payload.cwd : process.cwd()

console.log(JSON.stringify(checkEdit(toolName, args, cwd)))
