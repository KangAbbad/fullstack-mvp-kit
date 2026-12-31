import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'

const REPO_ROOT = resolve(import.meta.dirname, '..', '..')
const REGISTRY_PATH = join(REPO_ROOT, 'plugin', 'policy', 'rules-registry.json')
const RUBRICS_PATH = join(REPO_ROOT, 'plugin', 'policy', 'judgment-rubrics.json')
const FIXTURE_DIRS = ['positive', 'negative', 'adversarial', 'transcripts']
const RULE_FILES = ['plugin/rules/AGENTS.md', 'plugin/rules/swarm-model-routing.md']
const SKILLS_DIR = join(REPO_ROOT, 'plugin', 'skills')

function collectAllPolicyMdFiles() {
  const files = [...RULE_FILES]
  if (existsSync(SKILLS_DIR)) {
    for (const entry of readdirSync(SKILLS_DIR, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (!entry.isDirectory()) continue
      const skillRel = `plugin/skills/${entry.name}/SKILL.md`
      if (existsSync(join(REPO_ROOT, skillRel))) {
        files.push(skillRel)
      }
    }
  }
  return files
}

const EXCLUDED_SECTIONS = new Set([
  'Natural Writing Style',
  'Product-Facing Copy',
  'Reactive, Non-Blocking Delegation',
  'Contextual Domain Standards (Load On Demand)',
  'Contextual Domain Standards',
])

const IMPERATIVE_KEYWORD_RE = /\b(?:MUST|NEVER|wajib|dilarang)\b/i

// Built dynamically so edit-guard and this test never self-flag their own detector.
const SKIP_TOKEN_RE = new RegExp(
  [
    '\\b(?:it|test|describe)\\s*\\.\\s*(?:skip|only|todo)\\s*\\(',
    '\\b(?:xit|xtest|xdescribe|fit|ftest|fdescribe)\\s*\\(',
  ].join('|'),
)

const INDONESIAN_STOPWORDS_RE =
  /\b(?:yang|dan|tidak|dengan|untuk|pada|adalah|harus|wajib|dilarang|jangan|tanpa|atau)\b/i

function loadJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'))
}

function collectFixtureFiles() {
  const files = []
  for (const bucket of FIXTURE_DIRS) {
    const dir = join(REPO_ROOT, 'evals', 'fixtures', bucket)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.json')) {
        files.push(join(dir, entry.name))
      }
    }
  }
  return files.sort()
}

function collectFixtureIds(fixtureFiles) {
  const ids = new Map()
  for (const filePath of fixtureFiles) {
    const data = loadJson(filePath)
    if (typeof data?.id === 'string' && data.id.trim()) {
      ids.set(data.id.trim(), filePath)
    }
  }
  return ids
}

function stripCommentLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => (/^\s*(?:\/\/|\/\*|\*)/.test(line) ? '' : line))
}

function extractImperativeBullets(markdown) {
  const lines = markdown.split(/\r?\n/)
  const items = []
  let currentSection = ''
  let currentTop = null

  const flushTop = () => {
    if (!currentTop) return
    items.push(currentTop)
    currentTop = null
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const headingMatch = line.match(/^#+\s+(.+?)\s*$/)
    if (headingMatch) {
      flushTop()
      currentSection = headingMatch[1].trim()
      continue
    }

    if (EXCLUDED_SECTIONS.has(currentSection)) {
      continue
    }

    const topBullet = line.match(/^-\s+\*\*(.+?)\*\*(.*)$/)
    if (topBullet) {
      flushTop()
      currentTop = {
        lineNumber: i + 1,
        header: line.trim(),
        block: [line],
      }
      continue
    }

    const numberedSub = line.match(/^\s+\d+\.\s+\*\*(.+?)\*\*(.*)$/)
    if (numberedSub) {
      if (currentTop) currentTop.block.push(line)
      items.push({
        lineNumber: i + 1,
        header: line.trim(),
        block: [line],
      })
      continue
    }

    if (currentTop) {
      if (line.trim() === '' || /^---+$/.test(line.trim())) {
        flushTop()
      } else {
        currentTop.block.push(line)
      }
    }
  }
  flushTop()

  return items.filter((item) => IMPERATIVE_KEYWORD_RE.test(item.block.join('\n')))
}

describe('policy registry integrity', () => {
  const registry = loadJson(REGISTRY_PATH)
  const rulesById = new Map(
    (Array.isArray(registry.rules) ? registry.rules : []).map((rule) => [rule.id, rule]),
  )
  const fixtureFiles = collectFixtureFiles()
  const fixtureIds = collectFixtureIds(fixtureFiles)

  it('matches required rules-registry.json schema', () => {
    assert.equal(registry.schemaVersion, 1)
    assert.equal(typeof registry.ratchetBaseline, 'object')
    assert.ok(registry.ratchetBaseline !== null)

    const { maxGaps, maxTestSkips, minFixtureCount, lockedRuleIds } = registry.ratchetBaseline
    assert.equal(typeof maxGaps, 'number')
    assert.ok(maxGaps >= 0)
    assert.equal(typeof maxTestSkips, 'number')
    assert.equal(maxTestSkips, 0)
    assert.equal(typeof minFixtureCount, 'number')
    assert.ok(minFixtureCount > 0)
    assert.ok(Array.isArray(lockedRuleIds) && lockedRuleIds.length > 0)

    assert.ok(
      Array.isArray(registry.coveredRulePatterns) && registry.coveredRulePatterns.length > 0,
    )
    for (const entry of registry.coveredRulePatterns) {
      assert.equal(typeof entry.pattern, 'string')
      assert.ok(entry.pattern.trim().length > 0)
      assert.doesNotThrow(() => new RegExp(entry.pattern))
      assert.equal(typeof entry.ruleId, 'string')
      assert.ok(
        rulesById.has(entry.ruleId),
        `coveredRulePatterns references unknown ruleId "${entry.ruleId}"`,
      )
    }

    assert.ok(Array.isArray(registry.rules) && registry.rules.length > 0)
    const seenIds = new Set()
    for (const rule of registry.rules) {
      assert.equal(typeof rule.id, 'string')
      assert.ok(rule.id.trim().length > 0)
      assert.ok(!seenIds.has(rule.id), `Duplicate rule id "${rule.id}"`)
      seenIds.add(rule.id)

      assert.equal(typeof rule.sourceFile, 'string')
      assert.ok(
        existsSync(join(REPO_ROOT, rule.sourceFile)),
        `Rule "${rule.id}" sourceFile missing: ${rule.sourceFile}`,
      )
      assert.ok(rule.kind === 'invariant' || rule.kind === 'judgment')
      assert.ok(rule.status === 'enforced' || rule.status === 'gap')
      assert.ok(Array.isArray(rule.enforcement) && rule.enforcement.length > 0)
      assert.ok(Array.isArray(rule.enforcedBy))
      assert.ok(Array.isArray(rule.fixtures))
      assert.equal(typeof rule.summary, 'string')
      assert.ok(rule.summary.trim().length > 0)
    }
  })

  it('keeps every lockedRuleIds entry present in rules', () => {
    const missing = registry.ratchetBaseline.lockedRuleIds.filter((id) => !rulesById.has(id))
    assert.deepEqual(missing, [], `Missing locked rule IDs: ${missing.join(', ')}`)
  })

  it('verifies every enforcedBy path exists in the repo root', () => {
    const missing = []
    for (const rule of registry.rules) {
      for (const relPath of rule.enforcedBy) {
        if (!existsSync(join(REPO_ROOT, relPath))) {
          missing.push(`${rule.id}: ${relPath}`)
        }
      }
    }
    assert.deepEqual(missing, [], `Missing enforcedBy paths: ${missing.join('; ')}`)
  })

  it('verifies every fixture ID listed in rules exists as JSON under evals/fixtures/', () => {
    const missing = []
    for (const rule of registry.rules) {
      for (const fixtureId of rule.fixtures) {
        if (!fixtureIds.has(fixtureId)) {
          missing.push(`${rule.id}: ${fixtureId}`)
        }
      }
    }
    assert.deepEqual(
      missing,
      [],
      `Missing eval fixture IDs referenced by rules-registry.json: ${missing.join('; ')}`,
    )
  })

  it('enforces gap ratchet ceiling and non-empty waiverReason on gap/advisory-only rules', () => {
    const gaps = registry.rules.filter((rule) => rule.status === 'gap')
    assert.ok(
      gaps.length <= registry.ratchetBaseline.maxGaps,
      `Gap count ${gaps.length} exceeds ratchetBaseline.maxGaps (${registry.ratchetBaseline.maxGaps})`,
    )

    const missingWaivers = []
    for (const rule of registry.rules) {
      const isAdvisoryOnly =
        rule.status === 'gap' || rule.enforcement.includes('advisory-only')
      if (isAdvisoryOnly) {
        if (typeof rule.waiverReason !== 'string' || !rule.waiverReason.trim()) {
          missingWaivers.push(rule.id)
        }
      }
    }
    assert.deepEqual(
      missingWaivers,
      [],
      `Gap/advisory-only rules missing waiverReason: ${missingWaivers.join(', ')}`,
    )
  })

  it('meets ratchetBaseline.minFixtureCount across evals/fixtures/', () => {
    assert.ok(
      fixtureFiles.length >= registry.ratchetBaseline.minFixtureCount,
      `Found ${fixtureFiles.length} fixture files, expected >= ${registry.ratchetBaseline.minFixtureCount}`,
    )
  })

  it('contains zero skipped, focused, or todo tests in plugin/tests and tests', () => {
    const offenders = []
    for (const relDir of ['plugin/tests', 'tests']) {
      const dir = join(REPO_ROOT, relDir)
      if (!existsSync(dir)) continue
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.test.mjs')) continue
        const fullPath = join(dir, entry.name)
        const lines = stripCommentLines(readFileSync(fullPath, 'utf8'))
        for (let i = 0; i < lines.length; i += 1) {
          if (SKIP_TOKEN_RE.test(lines[i])) {
            offenders.push(`${relDir}/${entry.name}:${i + 1}: ${lines[i].trim()}`)
          }
        }
      }
    }
    assert.deepEqual(offenders, [], `Forbidden test skip/only/todo calls: ${offenders.join('; ')}`)
  })

  it('enforces imperative rule parity for plugin/rules/AGENTS.md and swarm-model-routing.md', () => {
    const compiled = registry.coveredRulePatterns.map((entry) => ({
      regex: new RegExp(entry.pattern),
      ruleId: entry.ruleId,
    }))

    const uncovered = []
    for (const relFile of collectAllPolicyMdFiles()) {
      const content = readFileSync(join(REPO_ROOT, relFile), 'utf8')
      const imperativeBullets = extractImperativeBullets(content)
      if (RULE_FILES.includes(relFile)) {
        assert.ok(
          imperativeBullets.length > 0,
          `Expected imperative bullets in ${relFile}`,
        )
      }
      for (const bullet of imperativeBullets) {
        const matched = compiled.find(
          (entry) => entry.regex.test(bullet.header) && rulesById.has(entry.ruleId),
        )
        if (!matched) {
          uncovered.push(`${relFile}:${bullet.lineNumber}: ${bullet.header}`)
        }
      }
    }
    assert.deepEqual(
      uncovered,
      [],
      `Uncovered imperative rules in plugin/rules/: ${uncovered.join('\n')}`,
    )
  })

  it('validates plugin/policy/judgment-rubrics.json schema and ruleId linkage', () => {
    const rubricsDoc = loadJson(RUBRICS_PATH)
    assert.equal(rubricsDoc.schemaVersion, 1)
    assert.equal(typeof rubricsDoc.provider, 'string')
    assert.ok(rubricsDoc.provider.trim().length > 0)
    assert.equal(typeof rubricsDoc.endpoint, 'string')
    assert.match(rubricsDoc.endpoint, /^https:\/\//)
    assert.equal(typeof rubricsDoc.defaultModel, 'string')
    assert.ok(rubricsDoc.defaultModel.trim().length > 0)
    assert.ok(Array.isArray(rubricsDoc.rubrics) && rubricsDoc.rubrics.length > 0)

    const seenIds = new Set()
    for (const rubric of rubricsDoc.rubrics) {
      assert.equal(typeof rubric.id, 'string')
      assert.ok(rubric.id.trim().length > 0)
      assert.ok(!seenIds.has(rubric.id), `Duplicate rubric id "${rubric.id}"`)
      seenIds.add(rubric.id)

      assert.equal(typeof rubric.ruleId, 'string')
      assert.ok(
        rulesById.has(rubric.ruleId),
        `Rubric "${rubric.id}" references unknown ruleId "${rubric.ruleId}"`,
      )
      assert.equal(typeof rubric.description, 'string')
      assert.ok(rubric.description.trim().length > 0)
      assert.equal(rubric.questionType, 'noul')
      assert.equal(typeof rubric.instructions, 'string')
      assert.ok(rubric.instructions.trim().length > 0)
      assert.doesNotMatch(
        rubric.instructions,
        INDONESIAN_STOPWORDS_RE,
        `Rubric "${rubric.id}" instructions must stay in English`,
      )
      assert.equal(typeof rubric.threshold, 'number')
      assert.ok(
        Number.isFinite(rubric.threshold) && rubric.threshold > 0 && rubric.threshold < 1,
        `Rubric "${rubric.id}" threshold must be in (0, 1)`,
      )
      assert.ok(
        rubric.escalateTo === 'force_ask' || rubric.escalateTo === 'continue',
        `Rubric "${rubric.id}" has invalid escalateTo "${rubric.escalateTo}"`,
      )
    }
  })
})
