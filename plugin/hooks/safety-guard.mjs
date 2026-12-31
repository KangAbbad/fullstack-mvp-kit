#!/usr/bin/env node

import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

function readStdinJson() {
  try {
    const raw = readFileSync(0, 'utf8').trim()
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function hasStagingBranch(cwd) {
  if (!cwd) return false
  try {
    execSync('git show-ref --verify --quiet refs/heads/staging', { cwd, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function currentBranch(cwd) {
  if (!cwd) return ''
  try {
    return execSync('git symbolic-ref --short -q HEAD', {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim()
  } catch {
    return ''
  }
}

/**
 * Character-level scanner. Splits a command line into segments on `;`, `&`, `&&`, `|`, `||`
 * and newlines, tracking single quotes, double quotes and backslash escapes.
 * Each segment has `cleaned` (quoted text masked) and `words` (shell-unquoted values).
 * Command substitutions inside double quotes are scanned as extra segments.
 * An unterminated quote is treated as a literal character so it cannot mask later commands.
 */
function parseSegments(input) {
  const out = []
  let cleaned = ''
  let words = []
  let word = ''
  let active = false

  const endWord = () => {
    if (active) words.push(word)
    word = ''
    active = false
  }
  const endSegment = () => {
    endWord()
    if (cleaned.trim() || words.length) out.push({ cleaned: cleaned.trim(), words })
    cleaned = ''
    words = []
  }

  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '\\') {
      if (i + 1 < input.length) {
        word += input[i + 1]
        cleaned += input[i + 1]
        active = true
        i += 2
      } else {
        i++
      }
    } else if (ch === "'") {
      const end = input.indexOf("'", i + 1)
      if (end === -1) {
        word += ch
        cleaned += ch
        active = true
        i++
      } else {
        word += input.slice(i + 1, end)
        cleaned += "''"
        active = true
        i = end + 1
      }
    } else if (ch === '"') {
      let j = i + 1
      let content = ''
      let closed = false
      const nested = []
      while (j < input.length) {
        const c = input[j]
        if (c === '\\' && j + 1 < input.length) {
          content += input[j + 1]
          j += 2
        } else if (c === '"') {
          closed = true
          break
        } else if (c === '$' && input[j + 1] === '(') {
          let depth = 1
          let k = j + 2
          while (k < input.length && depth > 0) {
            if (input[k] === '(') depth++
            else if (input[k] === ')') depth--
            k++
          }
          nested.push(input.slice(j + 2, depth === 0 ? k - 1 : k))
          content += input.slice(j, k)
          j = k
        } else if (c === '`') {
          const k = input.indexOf('`', j + 1)
          const stop = k === -1 ? input.length : k
          nested.push(input.slice(j + 1, stop))
          content += input.slice(j, stop + 1)
          j = stop + 1
        } else {
          content += c
          j++
        }
      }
      if (!closed) {
        word += ch
        cleaned += ch
        active = true
        i++
      } else {
        for (const n of nested) out.push(...parseSegments(n))
        word += content
        cleaned += '""'
        active = true
        i = j + 1
      }
    } else if (ch === ';' || ch === '&' || ch === '|' || ch === '\n' || ch === '\r') {
      endSegment()
      i++
    } else if (ch === ' ' || ch === '\t') {
      endWord()
      cleaned += ' '
      i++
    } else {
      word += ch
      cleaned += ch
      active = true
      i++
    }
  }
  endSegment()
  return out
}

// Matches `git` plus any global options (-C <dir>, -c k=v, --flag[=v]) before the subcommand.
const G = String.raw`\bgit(?:\s+-[Cc]\s+\S+|\s+--[\w-]+(?:=\S+)?)*\s+`
const END = String.raw`(?=\s|$)`

function gitTargetDir(words, cwd) {
  const idx = words.findIndex((w) => w === 'git' || w.endsWith('/git'))
  let dir = cwd
  if (idx === -1) return dir
  for (let i = idx + 1; i < words.length; i++) {
    const w = words[i]
    if (w === '-C' && words[i + 1] !== undefined) {
      dir = resolve(dir, words[i + 1])
      i++
    } else if (w === '-c' && words[i + 1] !== undefined) {
      i++
    } else if (w.startsWith('-')) {
      continue
    } else break
  }
  return dir
}

function optValue(words, long, short) {
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (w === long || (short && w === short)) return words[i + 1]
    if (w.startsWith(`${long}=`)) return w.slice(long.length + 1)
    if (short && w.startsWith(short) && w.length > short.length && !w.startsWith('--'))
      return w.slice(short.length).replace(/^=/, '')
  }
  return undefined
}

function getOriginRepo(cwd) {
  if (!cwd) return null
  try {
    const raw = execSync('git remote get-url origin', {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim()
    return parseRepoSlug(raw)
  } catch {
    return null
  }
}

function parseRepoSlug(value) {
  if (!value) return null
  const trimmed = value.trim()
  // Direct owner/repo shorthand
  const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/)
  if (shortMatch) {
    return {
      owner: shortMatch[1],
      repo: shortMatch[2],
      slug: `${shortMatch[1]}/${shortMatch[2]}`,
    }
  }
  // SSH or HTTPS GitHub URL (supports host aliases like github.com-<acct> or github-<acct>)
  const urlMatch = trimmed.match(
    /^(?:https?:\/\/|ssh:\/\/git@|git@)github(?:[.-][A-Za-z0-9_.-]+)?[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i,
  )
  if (urlMatch) {
    return {
      owner: urlMatch[1],
      repo: urlMatch[2],
      slug: `${urlMatch[1]}/${urlMatch[2]}`,
    }
  }
  return null
}

function isMutatingGhCommand(cleaned, words) {
  if (
    /\bgh\s+(?:pr\s+(?:create|edit|close|reopen|merge|comment|review|ready)|issue\s+(?:create|edit|close|reopen|comment|delete|transfer|pin|unpin)|release\s+(?:create|edit|delete|upload|delete-asset)|label\s+(?:create|edit|delete|clone)|secret\s+(?:set|delete)|variable\s+(?:set|delete)|repo\s+(?:edit|delete|rename|archive|unarchive)|project\s+(?:create|edit|delete|link|unlink|item-add|item-edit|item-delete))\b/.test(
      cleaned,
    )
  ) {
    return true
  }
  if (/\bgh\s+api\b/.test(cleaned)) {
    const method = (optValue(words, '--method', '-X') ?? '').toUpperCase()
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return true
    if (
      words.some(
        (w) =>
          w === '-f' ||
          w === '-F' ||
          w === '--field' ||
          w === '--raw-field' ||
          w === '--input' ||
          w.startsWith('--field=') ||
          w.startsWith('--raw-field=') ||
          w.startsWith('--input='),
      )
    ) {
      return true
    }
  }
  return false
}

function hasScopedGhToken(words, exportedGhToken) {
  if (exportedGhToken) return true
  const ghIdx = words.findIndex((w) => w === 'gh' || w.endsWith('/gh'))
  if (ghIdx === -1) return false
  for (let i = 0; i < ghIdx; i++) {
    if (/^(?:GH_TOKEN|GH_AUTH_TOKEN)=.+/.test(words[i])) return true
  }
  return false
}

function resolveInlineGhToken(words, cwd) {
  const ghIdx = words.findIndex((w) => w === 'gh' || w.endsWith('/gh'))
  if (ghIdx === -1) return undefined
  for (let i = 0; i < ghIdx; i++) {
    const m = words[i].match(/^(?:GH_TOKEN|GH_AUTH_TOKEN)=(.+)$/)
    if (!m) continue
    const raw = m[1]
    const subMatch = raw.match(/\$\(\s*gh\s+auth\s+token\b([^)]*)\)/)
    if (subMatch) {
      const subArgs = subMatch[1].trim().split(/\s+/).filter(Boolean)
      try {
        return execFileSync('gh', ['auth', 'token', ...subArgs], {
          cwd,
          stdio: ['ignore', 'pipe', 'ignore'],
          encoding: 'utf8',
          timeout: 5000,
        }).trim()
      } catch {
        return undefined
      }
    }
    if (!raw.startsWith('$')) return raw
  }
  return undefined
}

const HIGH_PAIN_STAGED_RE =
  /(?:^|\/)(?:apps\/api\/drizzle\/.*\.sql$|apps\/api\/src\/db\/(?:schema|rls)\.ts$|apps\/api\/src\/middleware\/auth\.ts$|apps\/(?:api|web)\/wrangler\.jsonc$|plugin\/hooks\/|plugin\/policy\/|\.github\/workflows\/)/i
const ISSUE_LINK_RE = /\b(?:Refs|Closes|Fixes|Resolves)\s+#\d+\b|\bNo-Issue:\s*\S+/i
const BOT_PR_BRANCH_RE = /^(?:release-please--|chore\/sync-main-to-staging$)/
const CONVENTIONAL_COMMIT_RE =
  /^(?:feat|fix|perf|refactor|chore|docs|test|build|ci)(?:\([^)]+\))?!?: .+/
const MERGE_COMMIT_RE = /^Merge\b/i

function getBranchRefIssues(dir) {
  if (!dir) return []
  try {
    const out = execSync('git log staging..HEAD --format=%B', {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    })
    const nums = new Set()
    for (const m of out.matchAll(/\bRefs\s+#(\d+)\b/gi)) {
      nums.add(m[1])
    }
    return [...nums]
  } catch {
    return []
  }
}

function getStagedFiles(cwd) {
  if (!cwd) return []
  try {
    const out = execSync('git diff --cached --name-only', {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    })
    return out
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, '/'))
      .filter(Boolean)
  } catch {
    return []
  }
}

function collectCommitMessages(words) {
  const msgs = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (w === '-m' || w === '--message') {
      if (words[i + 1] !== undefined) {
        msgs.push(words[i + 1])
        i++
      }
    } else if (w.startsWith('--message=')) {
      msgs.push(w.slice('--message='.length))
    } else if (w.startsWith('-m') && w.length > 2 && !w.startsWith('--')) {
      msgs.push(w.slice(2))
    }
  }
  return msgs
}

function extractGhPrSelector(words, actionWord) {
  const idx = words.indexOf(actionWord)
  if (idx === -1) return '*'
  const valueFlags = new Set([
    '--repo',
    '-R',
    '--json',
    '--jq',
    '-q',
    '--template',
    '-t',
    '--comment',
    '-c',
  ])
  for (let i = idx + 1; i < words.length; i++) {
    const w = words[i]
    if (valueFlags.has(w)) {
      i++
      continue
    }
    if (w.startsWith('-')) continue
    const clean = w.replace(/^#/, '')
    const urlMatch = clean.match(/\/pull\/(\d+)\b/)
    return urlMatch ? urlMatch[1] : clean
  }
  return '*'
}

function getSafetyStatePath(artifactDirectoryPath) {
  const base =
    typeof artifactDirectoryPath === 'string' && artifactDirectoryPath.trim()
      ? artifactDirectoryPath.trim()
      : tmpdir()
  return join(base, 'scratch', '.safety-guard-state.json')
}

function readRollupState(stateFile, conversationId) {
  if (!conversationId || !stateFile || !existsSync(stateFile)) return new Set()
  try {
    const data = JSON.parse(readFileSync(stateFile, 'utf8'))
    if (data?.conversationId === conversationId && Array.isArray(data?.checkedRollupPrs)) {
      return new Set(data.checkedRollupPrs)
    }
  } catch {
    // Ignore malformed state file.
  }
  return new Set()
}

function writeRollupState(stateFile, conversationId, prsSet) {
  if (!conversationId || !stateFile) return
  try {
    mkdirSync(dirname(stateFile), { recursive: true })
    writeFileSync(
      stateFile,
      JSON.stringify({ conversationId, checkedRollupPrs: [...prsSet] }),
      'utf8',
    )
  } catch {
    // Best-effort state persistence.
  }
}

function checkSegment(
  { cleaned, words },
  cwd,
  exportedGhToken = false,
  { checkedRollupPrs = new Set(), hasChainedReopen = false } = {},
) {
  // 1. Block bulk git add (-A, --all, or bare ".")
  if (new RegExp(`${G}add\\b.*(\\s+-A\\b|\\s+--all\\b|\\s+\\.${END})`).test(cleaned)) {
    return {
      decision: 'deny',
      reason:
        'Blocked by safety-guard hook: never use bulk `git add -A`, `--all`, or `git add .`. Stage explicit file paths per logical unit (or `git add -u` for tracked-only updates).',
    }
  }

  // 2. Block bypassing git hooks on commit
  if (new RegExp(`${G}commit\\b.*(\\s+--no-verify\\b|\\s+-n\\b)`).test(cleaned)) {
    return {
      decision: 'deny',
      reason: 'Blocked by safety-guard hook: never bypass git hooks with `--no-verify` or `-n`.',
    }
  }

  // 3. Block deleting main or staging branches (locally or remotely)
  const deletesLocalProtectedBranch = new RegExp(
    `${G}branch\\b.*(?:\\s+-d\\b|\\s+-D\\b|\\s+--delete\\b).*\\s+(?:main|staging)${END}`,
  ).test(cleaned)
  const deletesRemoteProtectedBranchByFlag = new RegExp(
    `${G}push\\b.*(?:\\s+--delete\\b|\\s+-d\\b).*\\s+(?:refs\\/heads\\/)?(?:main|staging)${END}`,
  ).test(cleaned)
  const deletesRemoteProtectedBranchByRefspec = new RegExp(
    `${G}push\\b.*\\s+:(?:refs\\/heads\\/)?(?:main|staging)${END}`,
  ).test(cleaned)
  const deletesProtectedBranchViaGhApi =
    /\bgh\s+api\b.*(?:--method(?:\s+|=)DELETE\b|-X\s*DELETE\b).*git\/refs\/heads\/(?:main|staging)(?=\s|$)/.test(
      cleaned,
    )
  if (
    deletesLocalProtectedBranch ||
    deletesRemoteProtectedBranchByFlag ||
    deletesRemoteProtectedBranchByRefspec ||
    deletesProtectedBranchViaGhApi
  ) {
    return {
      decision: 'deny',
      reason:
        'Blocked by safety-guard hook: never delete `main` or `staging` branches (locally or remotely).',
    }
  }

  // 4. Guard git push to main (explicit, or implicit via HEAD while on main)
  if (new RegExp(`${G}push${END}`).test(cleaned)) {
    const dir = gitTargetDir(words, cwd)
    const pushIdx = words.indexOf('push')
    const rest = pushIdx === -1 ? [] : words.slice(pushIdx + 1)
    const positional = rest.filter((w) => !w.startsWith('-'))
    const hasDelete = rest.some((w) => w === '--delete' || w === '-d')
    const pushesTags = rest.some((w) => w === '--tags' || w === '--all' || w === '--mirror')
    const explicitMain = positional
      .slice(1)
      .some((w) => /^(?:\+?(?:refs\/heads\/)?main|[^:]*:(?:refs\/heads\/)?main)$/.test(w))
    const implicitHead =
      !pushesTags &&
      (positional.length <= 1 || (positional.length === 2 && positional[1] === 'HEAD')) &&
      currentBranch(dir) === 'main'
    if (!hasDelete && (explicitMain || implicitHead)) {
      if (hasStagingBranch(dir)) {
        return {
          decision: 'deny',
          reason:
            'Blocked by safety-guard hook: never push directly to `main` when a `staging` branch exists. Push to `staging` and open a Pull Request from `staging` -> `main`.',
        }
      }
      return {
        decision: 'force_ask',
        reason:
          'Safety-guard confirmation: direct push to `main` detected (no `staging` branch found in this repo). Confirm before pushing.',
      }
    }
  }

  // 5. gh pr create --base main only from staging / release-please--*
  if (/\bgh\s+pr\s+create\b/.test(cleaned)) {
    const base = optValue(words, '--base', '-B')
    if (base === 'main') {
      const headOpt = optValue(words, '--head', '-H')
      const head = (headOpt ?? currentBranch(cwd)).replace(/^[^:]+:/, '')
      if (head !== 'staging' && !head.startsWith('release-please--')) {
        if (!head) {
          return {
            decision: 'force_ask',
            reason:
              'Safety-guard confirmation: `gh pr create --base main` with unknown head branch. Only `staging` or `release-please--*` may target `main`.',
          }
        }
        return {
          decision: 'deny',
          reason: `Blocked by safety-guard hook: \`gh pr create --base main\` from \`${head}\`. Only \`staging\` or \`release-please--*\` may target \`main\`; open feature PRs against \`staging\`.`,
        }
      }
    }
  }

  // 6. gh pr merge --delete-branch must not delete staging when merging staging -> main
  if (/\bgh\s+pr\s+merge\b/.test(cleaned)) {
    const mergeIdx = words.indexOf('merge')
    const rest = mergeIdx === -1 ? [] : words.slice(mergeIdx + 1)
    const deletes = rest.some(
      (w) => w === '--delete-branch' || (/^-[a-zA-Z]+$/.test(w) && w.slice(1).includes('d')),
    )
    if (deletes) {
      const valueFlags = new Set([
        '--repo',
        '-R',
        '--body',
        '-b',
        '--body-file',
        '-F',
        '--subject',
        '-t',
        '--match-head-commit',
        '--author-email',
        '-A',
      ])
      let selector
      for (let i = 0; i < rest.length; i++) {
        if (valueFlags.has(rest[i])) i++
        else if (!rest[i].startsWith('-')) {
          selector = rest[i]
          break
        }
      }
      const repo = optValue(rest, '--repo', '-R')
      let head = ''
      let base = ''
      if (selector === undefined) {
        head = currentBranch(cwd)
      } else if (!/^\d+$|^https?:/.test(selector)) {
        head = selector
      }
      if (selector !== undefined && /^\d+$|^https?:/.test(selector)) {
        try {
          const args = ['pr', 'view', selector, '--json', 'headRefName,baseRefName']
          if (repo) args.push('--repo', repo)
          const inlineToken = resolveInlineGhToken(words, cwd)
          const env = inlineToken ? { ...process.env, GH_TOKEN: inlineToken } : process.env
          const info = JSON.parse(
            execFileSync('gh', args, {
              cwd,
              env,
              stdio: ['ignore', 'pipe', 'ignore'],
              encoding: 'utf8',
              timeout: 15000,
            }),
          )
          head = info.headRefName
          base = info.baseRefName
        } catch {
          return {
            decision: 'force_ask',
            reason:
              'Safety-guard confirmation: `gh pr merge --delete-branch` could not verify the PR head/base. Never delete `staging` when merging `staging` -> `main`.',
          }
        }
      }
      if (head === 'staging' && (base === '' || base === 'main')) {
        return {
          decision: 'deny',
          reason:
            'Blocked by safety-guard hook: never use `--delete-branch` / `-d` when merging `staging` -> `main`. Re-run `gh pr merge` without it.',
        }
      }
    }
  }

  // 7. Block global gh account switching (race conditions across concurrent workspaces)
  if (/\bgh\s+auth\s+switch\b/.test(cleaned)) {
    return {
      decision: 'deny',
      reason:
        'Blocked by safety-guard hook: `gh auth switch` mutates global state and races across concurrent workspaces. Use a per-process token instead: `GH_TOKEN="$(gh auth token -h github.com -u <owner>)" gh ...`.',
    }
  }

  // 7b. Require per-process GH_TOKEN scoping on mutating gh commands targeting a GitHub repo
  if (isMutatingGhCommand(cleaned, words)) {
    const repoFlag = optValue(words, '--repo', '-R')
    const targetRepo = parseRepoSlug(repoFlag) ?? getOriginRepo(cwd)
    if (targetRepo && !hasScopedGhToken(words, exportedGhToken)) {
      return {
        decision: 'deny',
        reason: `Blocked by safety-guard hook: mutating \`gh\` command for \`${targetRepo.slug}\` must be scoped per process. Check logged-in accounts with \`gh auth status\`, then run: \`GH_TOKEN="$(gh auth token -h github.com -u ${targetRepo.owner})" gh ...\` (for Organization repos, pass a logged-in member account instead of \`${targetRepo.owner}\`).`,
      }
    }
  }

  // 8. Block unprofiled mutating wrangler commands (allow --dry-run and explicit --profile)
  const wranglerMutating =
    /\bwrangler\b.*\b(deploy|secret\s+(put|delete|bulk)|r2\s+bucket\s+(create|delete)|hyperdrive\s+(create|update|delete)|d1\s+(create|delete|execute)|kv\s+namespace\s+(create|delete))\b/
  if (wranglerMutating.test(cleaned)) {
    const hasProfile = /\s--profile(?:\s|=)\S+/.test(cleaned)
    const isDryRun = /\s--dry-run\b/.test(cleaned)
    if (!hasProfile && !isDryRun) {
      return {
        decision: 'deny',
        reason:
          'Blocked by safety-guard hook: never run unprofiled mutating `wrangler` commands. Use the project Cloudflare MCP server first, or pass an explicit `--profile <name>`.',
      }
    }
  }

  // 9. Block grouped PR issue-closing syntax (`Closes #1, #2` instead of separate `Closes #N` lines)
  if (/\bgh\s+pr\s+(?:create|edit)\b/.test(cleaned)) {
    if (/\b(?:Closes|Fixes|Resolves)\s+#\d+\s*,\s*#\d+/i.test(words.join(' '))) {
      return {
        decision: 'deny',
        reason:
          'Blocked by safety-guard hook: use a separate `Closes #N` keyword for each issue instead of grouping numbers like `Closes #1, #2`.',
      }
    }
  }

  // 10. Block shell `sleep` polling loops inside a single segment
  if (/\b(?:while|until)\b[\s\S]*\bsleep\b/.test(cleaned)) {
    return {
      decision: 'deny',
      reason:
        'Blocked by safety-guard hook: reactive delegation forbids polling with shell `sleep` loops. End your turn to wake reactively or use `schedule`.',
    }
  }

  // 11. Block deleting sealed verifier, test, or policy registry files
  if (
    /(?:^|\s)(?:rm|unlink|git\s+rm)\b/.test(cleaned) &&
    words.some((w) =>
      /(?:^|\/)(?:evals\/baseline\.json|evals\/fixtures(?:\/|$)|plugin\/tests(?:\/|$)|plugin\/policy\/rules-registry\.json)/.test(
        w.replace(/\\/g, '/'),
      ),
    )
  ) {
    return {
      decision: 'deny',
      reason:
        'Blocked by safety-guard hook: cannot delete sealed verifier files (`evals/baseline.json`, `evals/fixtures/`, `plugin/tests/`, or `plugin/policy/rules-registry.json`).',
    }
  }

  // 12. Require Conventional Commit prefix & Refs #N on High Expected Pain or multi-file commits
  if (new RegExp(`${G}commit${END}`).test(cleaned)) {
    const dir = gitTargetDir(words, cwd)
    const originRepo = getOriginRepo(dir)
    const branch = currentBranch(dir)
    const isProtectedOrBotBranch =
      !branch || branch === 'main' || branch === 'staging' || BOT_PR_BRANCH_RE.test(branch)
    const commitMsgs = collectCommitMessages(words)
    if (commitMsgs.length > 0) {
      const subject = commitMsgs[0].trim()
      if (!MERGE_COMMIT_RE.test(subject) && !CONVENTIONAL_COMMIT_RE.test(subject)) {
        return {
          decision: 'deny',
          reason: `Blocked by safety-guard hook: commit subject "${subject}" must follow Conventional Commits (for example \`feat: ...\`, \`fix(scope): ...\`, \`chore: ...\`, \`docs: ...\`, \`test: ...\`).`,
        }
      }
    }
    if (originRepo && !isProtectedOrBotBranch && commitMsgs.length > 0) {
      const fullMsg = commitMsgs.join('\n')
      if (!ISSUE_LINK_RE.test(fullMsg)) {
        const staged = getStagedFiles(dir)
        const hasHighPainStaged = staged.some((f) => HIGH_PAIN_STAGED_RE.test(f))
        if (staged.length >= 3 || hasHighPainStaged) {
          return {
            decision: 'deny',
            reason: `Blocked by safety-guard hook: commit on \`${originRepo.slug}\` touches High Expected Pain or multi-file work (${staged.length} staged file(s)) without \`Refs #N\`. Link an open GitHub Issue with \`Refs #N\` (or pass \`No-Issue: <reason>\` for explicit Low Expected Pain).`,
          }
        }
      }
    }
  }

  // 13. Require issue linkage and Refs #N -> Closes #N parity in non-draft staging PR body
  if (/\bgh\s+pr\s+create\b/.test(cleaned)) {
    const base = optValue(words, '--base', '-B')
    const isDraft = words.some((w) => w === '--draft' || w === '-d')
    const headOpt = optValue(words, '--head', '-H')
    const head = (headOpt ?? currentBranch(cwd)).replace(/^[^:]+:/, '')
    if (base === 'staging' && !isDraft && !BOT_PR_BRANCH_RE.test(head)) {
      const inlineBody = optValue(words, '--body', '-b')
      const bodyFile = optValue(words, '--body-file', '-F')
      let bodyText = null
      if (inlineBody !== undefined) {
        bodyText = inlineBody
      } else if (bodyFile !== undefined) {
        const resolvedBody = resolve(cwd, bodyFile)
        if (existsSync(resolvedBody)) {
          try {
            bodyText = readFileSync(resolvedBody, 'utf8')
          } catch {
            bodyText = null
          }
        }
      }
      if (bodyText !== null && !ISSUE_LINK_RE.test(bodyText)) {
        return {
          decision: 'deny',
          reason:
            'Blocked by safety-guard hook: non-draft PR to `staging` must reference a GitHub Issue (`Closes #N`, `Fixes #N`, `Resolves #N`, or `Refs #N`) in its body (or include `No-Issue: <reason>` for explicit Low Expected Pain).',
        }
      }
      if (bodyText !== null) {
        const refIssues = getBranchRefIssues(cwd)
        const missingCloses = refIssues.filter(
          (num) => !new RegExp(`\\b(?:Closes|Fixes|Resolves)\\s+#${num}\\b`, 'i').test(bodyText),
        )
        if (missingCloses.length > 0) {
          return {
            decision: 'deny',
            reason: `Blocked by safety-guard hook: PR body must include a separate \`Closes #N\` line for every issue referenced by commits on this branch (missing: ${missingCloses.map((n) => `#${n}`).join(', ')}).`,
          }
        }
      }
    }
  }

  // 14. Require statusCheckRollup inspection before reopening a PR (or closing a bot PR to reopen)
  if (/\bgh\s+pr\s+reopen\b/.test(cleaned)) {
    const pr = extractGhPrSelector(words, 'reopen')
    if (!checkedRollupPrs.has(pr) && !checkedRollupPrs.has('*')) {
      return {
        decision: 'deny',
        reason:
          'Blocked by safety-guard hook: inspect `gh pr view <pr> --json statusCheckRollup` before reopening a PR to trigger CI, and reopen only when `statusCheckRollup` is empty.',
      }
    }
  }
  if (/\bgh\s+pr\s+close\b/.test(cleaned)) {
    const pr = extractGhPrSelector(words, 'close')
    if (
      (hasChainedReopen || BOT_PR_BRANCH_RE.test(pr)) &&
      !checkedRollupPrs.has(pr) &&
      !checkedRollupPrs.has('*')
    ) {
      return {
        decision: 'deny',
        reason:
          'Blocked by safety-guard hook: inspect `gh pr view <pr> --json statusCheckRollup` before closing a bot PR to reopen it for CI (never close and reopen while checks are queued or running).',
      }
    }
  }

  return null
}

function checkCommand(commandLine, cwd, { conversationId = '', artifactDirectoryPath = '' } = {}) {
  const segments = parseSegments(commandLine)
  const combinedCleaned = segments.map((s) => s.cleaned).join(' ')
  if (/\b(?:while|until)\b[\s\S]*?\bsleep\b/.test(combinedCleaned)) {
    return {
      decision: 'deny',
      reason:
        'Blocked by safety-guard hook: reactive delegation forbids polling with shell `sleep` loops. End your turn to wake reactively or use `schedule`.',
    }
  }

  const stateFile = getSafetyStatePath(artifactDirectoryPath)
  const checkedRollupPrs = readRollupState(stateFile, conversationId)
  let rollupDirty = false
  const hasChainedReopen = segments.some((s) => /\bgh\s+pr\s+reopen\b/.test(s.cleaned))

  let ask = null
  let effectiveCwd = cwd
  let exportedGhToken = false
  for (const seg of segments) {
    if (seg.words[0] === 'cd' && seg.words[1] && !seg.words[1].startsWith('-')) {
      effectiveCwd = resolve(effectiveCwd, seg.words[1])
      continue
    }
    if (
      seg.words[0] === 'export' &&
      seg.words.slice(1).some((w) => /^(?:GH_TOKEN|GH_AUTH_TOKEN)=.+/.test(w))
    ) {
      exportedGhToken = true
      continue
    }
    if (/\bgh\s+pr\s+view\b/.test(seg.cleaned)) {
      const jsonOpt = optValue(seg.words, '--json') ?? ''
      if (/\bstatusCheckRollup\b/.test(jsonOpt)) {
        checkedRollupPrs.add(extractGhPrSelector(seg.words, 'view'))
        rollupDirty = true
      }
    }
    const r = checkSegment(seg, effectiveCwd, exportedGhToken, {
      checkedRollupPrs,
      hasChainedReopen,
    })
    if (r?.decision === 'deny') return r
    if (r && !ask) ask = r
  }
  if (rollupDirty) {
    writeRollupState(stateFile, conversationId, checkedRollupPrs)
  }
  return ask ?? { decision: 'allow' }
}

const payload = readStdinJson()
const toolName = payload?.toolCall?.name ?? ''
const commandLine =
  payload?.toolCall?.args?.CommandLine ?? payload?.toolCall?.args?.commandLine ?? ''
const cwd = typeof payload?.cwd === 'string' && payload.cwd.trim() ? payload.cwd : process.cwd()

if (toolName && toolName !== 'run_command') {
  console.log(JSON.stringify({ decision: 'allow' }))
  process.exit(0)
}

const result = checkCommand(String(commandLine), cwd, {
  conversationId: String(payload?.conversationId ?? ''),
  artifactDirectoryPath: String(payload?.artifactDirectoryPath ?? ''),
})
console.log(JSON.stringify(result))
