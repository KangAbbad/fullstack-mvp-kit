#!/usr/bin/env node

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BROWSER_SLASH_RE = /(?:^|[\s,(])\/browser\b/i;

const AUTH_SIGNAL_RE =
  /\b(?:login|log\s+in|sign\s+in|signin|sign\s+up|masuk|auth(?:enticat\w*)?|password|kata\s+sandi|passcode|credential(?:s)?|kredensial|oauth|sso|session|sesi|admin|dashboard|portal|checkout|billing|account|akun|settings|pengaturan|inbox|gmail|otp|2fa|mfa|logged\s+in|terlogin)\b/i;

const LOCAL_HOST_RE = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[?::1\]?)$/i;

const CODE_FILE_EXT_RE =
  /\.(?:[cm]?[jt]sx?|jsonc?|mjs|cjs|md|yml|yaml|sql|css|scss|html?|png|jpe?g|svg|webp|ico|env|vars|toml|lock|txt|log|map|sh|py|go|rs)$/i;

const ENV_SEARCH_PATH_RE =
  /(?:^|\/)(?:\.env(?:\.[a-z0-9_-]+)?|\.dev\.vars(?:\.[a-z0-9_-]+)?|seed[^/]*\.[cm]?[jt]sx?|seed[^/]*\.sql|.*(?:fixture|auth|login|credential|e2e)[^/]*)$/i;

const ENV_SEARCH_CMD_BIN_RE =
  /(?:^|[\s;|&(])(?:grep|rg|ag|ack|find|ls|cat|head|tail|sed|awk|node|python3?|dotenv)\b/i;

const ENV_SEARCH_CMD_TARGET_RE =
  /(?:\.env\b|\.env\.|\.dev\.vars|\bseed\b|\bfixture\b|\be2e\b|\btest[_-]?user\b|\btest[_-]?email\b|\bdemo[_-]?user\b|\bauth\b|\bcredential)/i;

const EXTERNAL_BROWSER_MCP_RE =
  /^(?:chrome-devtools|playwright|puppeteer|selenium|browser-use|browserbase)(?:[-_]|$)/i;

const CHROME_DEVTOOLS_MCP_RE = /^chrome-devtools(?:[-_]|$)/i;

// Tier A: strictly read-only passive diagnostics (default-deny outside this list).
export const CHROME_DEVTOOLS_READONLY_ALLOW = new Set([
  "performance_start_trace",
  "performance_stop_trace",
  "performance_analyze_insight",
  "performance_analyze_custom_track",
  "take_heapsnapshot",
  "lighthouse_audit",
  "get_console_message",
  "list_console_messages",
  "get_css_styles",
  "get_devtools_comments",
  "list_pages",
  "take_snapshot",
  "take_screenshot",
]);

// Tier B: secret-adjacent or runtime-instrumentation tools require explicit user approval.
export const CHROME_DEVTOOLS_APPROVAL_TOOLS = new Set([
  "list_network_requests",
  "get_network_request",
  "select_page",
  "open_devtools",
  "reveal_in_devtools",
  "emulate",
  "resize_page",
  "screencast_start",
  "screencast_stop",
  "set_logpoints",
  "resolve_devtools_comment",
]);

export function classifyChromeDevtoolsTool(toolName) {
  const normalized = String(toolName ?? "").trim().toLowerCase();
  if (CHROME_DEVTOOLS_READONLY_ALLOW.has(normalized)) {
    return { decision: "allow", tier: "A" };
  }
  if (CHROME_DEVTOOLS_APPROVAL_TOOLS.has(normalized)) {
    return {
      decision: "force_ask",
      tier: "B",
      reason: `Approval required for chrome-devtools tool "${normalized}" (Tier B: may expose headers/cookies or change runtime inspection state). Confirm before running.`,
    };
  }
  return {
    decision: "deny",
    tier: "C",
    reason: `Blocked by browser-auth-guard hook: chrome-devtools tool "${normalized || "(unknown)"}" is denied (Tier C / fail-closed default-deny). Use invoke_subagent(TypeName="browser") for navigation, interaction, or page scripting.`,
  };
}

const EXTERNAL_BROWSER_AUTOMATION_BIN_RE =
  /^(?:.*\/)?(?:playwright|playwright-cli|puppeteer|chromedriver|geckodriver|selenium-server|selenium-standalone)(?:\.(?:cmd|exe|bat))?$/i;

const EXTERNAL_BROWSER_BIN_RE =
  /^(?:.*\/)?(?:google-chrome(?:-stable|-beta|-dev)?|chromium(?:-browser)?|msedge|microsoft-edge|brave-browser|brave|firefox|safari|google\s+chrome)(?:\.exe)?$/i;

const MAC_OPEN_BROWSER_APP_RE =
  /^open\s+(?:-[a-zA-Z]+\s+)*-a\s+["']?(?:Google\s+Chrome|Chromium|Safari|Firefox|Arc|Brave\s+Browser|Brave|Microsoft\s+Edge|Edge|Opera|Vivaldi)["']?(?:\s|$)/i;

const SYSTEM_OPEN_URL_RE = /^(?:xdg-open|open)\s+["']?https?:\/\//i;

const INLINE_RUNTIME_RE = /^(?:.*\/)?(?:node|python3?|bun|deno)$/i;
const INLINE_FLAG_RE = /(?:^|\s)(?:-e|--eval|-c)(?=\s)/;
const INLINE_BROWSER_LIB_RE =
  /\b(?:playwright|sync_playwright|async_playwright|puppeteer|selenium|webdriver)\b/i;

const HOST_CONFIG_FILES = [
  "package.json",
  "wrangler.jsonc",
  "wrangler.toml",
  "apps/web/wrangler.jsonc",
  "apps/api/wrangler.jsonc",
  "apps/web/package.json",
  "apps/api/package.json",
];

function readStdinJson() {
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function hashPrompt(text) {
  return createHash("sha256")
    .update(String(text ?? "").trim())
    .digest("hex")
    .slice(0, 16);
}

export function getStateFilePath(artifactDirectoryPath) {
  const base =
    typeof artifactDirectoryPath === "string" && artifactDirectoryPath.trim()
      ? artifactDirectoryPath.trim()
      : tmpdir();
  return join(base, "scratch", ".browser-auth-state.json");
}

export function readState(stateFile) {
  try {
    if (!existsSync(stateFile)) return null;
    const data = JSON.parse(readFileSync(stateFile, "utf8"));
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

export function writeState(stateFile, state) {
  try {
    mkdirSync(join(stateFile, ".."), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state), "utf8");
  } catch {
    // State persistence is best-effort.
  }
}

export function clearState(stateFile) {
  try {
    if (existsSync(stateFile)) rmSync(stateFile, { force: true });
  } catch {
    // Ignore cleanup errors.
  }
}

export function hasBrowserSlashCommand(text) {
  return BROWSER_SLASH_RE.test(String(text ?? ""));
}

export function hasAuthSignal(text) {
  return AUTH_SIGNAL_RE.test(String(text ?? ""));
}

function normalizeHost(raw) {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

export function extractHosts(text) {
  const hosts = new Set();
  const source = String(text ?? "");

  for (const match of source.matchAll(/https?:\/\/([^/\s:?#"'`<>)]+)/gi)) {
    const host = normalizeHost(match[1]);
    if (host) hosts.add(host);
  }

  for (const match of source.matchAll(
    /\b(localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?\b/gi,
  )) {
    hosts.add(normalizeHost(match[1]));
  }

  for (const match of source.matchAll(
    /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)\b/gi,
  )) {
    const candidate = normalizeHost(match[1]);
    if (!candidate || candidate.length < 4) continue;
    if (CODE_FILE_EXT_RE.test(candidate)) continue;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(candidate)) {
      hosts.add(candidate);
      continue;
    }
    const tld = candidate.split(".").pop();
    if (!tld || tld.length < 2 || /^\d+$/.test(tld)) continue;
    hosts.add(candidate);
  }

  return [...hosts];
}

export function isLocalHost(host) {
  const h = normalizeHost(host);
  return (
    LOCAL_HOST_RE.test(h) ||
    h.endsWith(".local") ||
    h.endsWith(".localhost") ||
    h.endsWith(".test")
  );
}

/**
 * Collects non-secret configured app hostnames from workspace metadata files only.
 * Never reads .env* or .dev.vars* files.
 */
export function collectWorkspaceHosts(cwd, workspacePaths = []) {
  const roots = [];
  if (typeof cwd === "string" && cwd.trim()) roots.push(cwd.trim());
  if (Array.isArray(workspacePaths)) {
    for (const p of workspacePaths) {
      if (typeof p === "string" && p.trim() && !roots.includes(p.trim())) {
        roots.push(p.trim());
      }
    }
  }

  const hosts = new Set();
  for (const root of roots) {
    for (const rel of HOST_CONFIG_FILES) {
      const fullPath = join(root, rel);
      try {
        if (!existsSync(fullPath)) continue;
        const content = readFileSync(fullPath, "utf8");
        for (const host of extractHosts(content)) {
          // Ignore common documentation/registry/vendor hosts in package.json
          if (
            /(?:^|\.)(?:npmjs\.org|github\.com|gitlab\.com|cloudflare\.com|w3\.org|example\.com)$/i.test(
              host,
            )
          ) {
            continue;
          }
          hosts.add(host);
        }
      } catch {
        // Ignore unreadable config files.
      }
    }
  }
  return [...hosts];
}

function hostMatchesWorkspace(host, workspaceHosts) {
  const h = normalizeHost(host);
  if (isLocalHost(h)) return true;
  return workspaceHosts.some(
    (wh) => h === wh || h.endsWith(`.${wh}`) || wh.endsWith(`.${h}`),
  );
}

export function classifyBrowserRequest(
  text,
  { cwd, workspacePaths = [], workspaceHosts } = {},
) {
  const authDetected = hasAuthSignal(text);
  const knownHosts =
    workspaceHosts ?? collectWorkspaceHosts(cwd, workspacePaths);
  const hosts = extractHosts(text);
  const externalHosts = hosts.filter(
    (host) => !hostMatchesWorkspace(host, knownHosts),
  );

  if (externalHosts.length > 0) {
    if (!authDetected) {
      return {
        classification: "no_auth_signal",
        needsAuth: false,
        externalHosts: [],
      };
    }
    return {
      classification: "external_platform",
      needsAuth: true,
      externalHosts,
    };
  }

  return {
    classification: "app_local",
    needsAuth: true,
    externalHosts: [],
  };
}

function stripHeredocs(commandLine) {
  return String(commandLine ?? "").replace(
    /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[\s\S]*?\r?\n\2(?=\s|$)/g,
    "",
  );
}

function stripLeadingEnvAndWrappers(segment) {
  let rest = String(segment ?? "").trim();
  while (rest) {
    const envMatch = rest.match(
      /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s;|&]+)\s+/,
    );
    if (envMatch) {
      rest = rest.slice(envMatch[0].length).trimStart();
      continue;
    }
    const wrapperMatch = rest.match(
      /^(?:sudo|env|command|exec|npx|pnpx|bunx)\s+(?:-[a-zA-Z-]+\s+)*/i,
    );
    if (wrapperMatch) {
      rest = rest.slice(wrapperMatch[0].length).trimStart();
      continue;
    }
    const dlxMatch = rest.match(
      /^(?:pnpm\s+(?:exec|dlx)|yarn\s+dlx|uv\s+run|python3?\s+-m|npm\s+exec(?:\s+--)?)\s+/i,
    );
    if (dlxMatch) {
      rest = rest.slice(dlxMatch[0].length).trimStart();
      continue;
    }
    break;
  }
  return rest;
}

function extractFirstToken(segment) {
  const s = String(segment ?? "").trim();
  if (!s) return "";
  if (s[0] === '"' || s[0] === "'") {
    const end = s.indexOf(s[0], 1);
    return end === -1 ? s.slice(1) : s.slice(1, end);
  }
  const match = s.match(/^[^\s;|&]+/);
  return match ? match[0] : "";
}

export function detectExternalBrowserToolCall(toolName, args) {
  if (!args || typeof args !== "object") return null;

  if (toolName === "call_mcp_tool") {
    const serverName = String(
      args.ServerName ?? args.serverName ?? "",
    ).trim();
    if (serverName && CHROME_DEVTOOLS_MCP_RE.test(serverName)) {
      const mcpTool = String(args.ToolName ?? args.toolName ?? "").trim();
      const policy = classifyChromeDevtoolsTool(mcpTool);
      if (policy.decision === "allow") return null;
      return {
        label: `MCP server "${serverName}" tool "${mcpTool || "(unknown)"}"`,
        decision: policy.decision,
        reason: policy.reason,
      };
    }
    if (serverName && EXTERNAL_BROWSER_MCP_RE.test(serverName)) {
      return `MCP server "${serverName}"`;
    }
    return null;
  }

  if (toolName === "run_command") {
    const rawCmd = String(args.CommandLine ?? args.commandLine ?? "");
    const cleaned = stripHeredocs(rawCmd);
    const segments = cleaned.split(/\s*(?:&&|\|\||;|\r?\n|\|)\s*/);

    for (const rawSeg of segments) {
      const seg = stripLeadingEnvAndWrappers(rawSeg);
      if (!seg) continue;

      if (MAC_OPEN_BROWSER_APP_RE.test(seg) || SYSTEM_OPEN_URL_RE.test(seg)) {
        return `external browser launch command`;
      }

      const firstToken = extractFirstToken(seg);
      if (!firstToken) continue;

      if (EXTERNAL_BROWSER_AUTOMATION_BIN_RE.test(firstToken)) {
        return `external browser automation "${firstToken}"`;
      }

      if (EXTERNAL_BROWSER_BIN_RE.test(firstToken)) {
        return `external browser binary "${firstToken}"`;
      }

      if (
        INLINE_RUNTIME_RE.test(firstToken) &&
        INLINE_FLAG_RE.test(seg) &&
        INLINE_BROWSER_LIB_RE.test(seg)
      ) {
        return `inline external browser automation script`;
      }
    }
  }

  return null;
}

export function isRepoEnvSearchToolCall(toolName, args) {
  if (!args || typeof args !== "object") return false;
  if (toolName === "read_file") {
    const rawPath = String(args.Path ?? args.path ?? "").replace(/\\/g, "/");
    return Boolean(rawPath) && ENV_SEARCH_PATH_RE.test(rawPath);
  }
  if (toolName === "run_command") {
    const cmd = String(args.CommandLine ?? args.commandLine ?? "");
    return (
      ENV_SEARCH_CMD_BIN_RE.test(cmd) && ENV_SEARCH_CMD_TARGET_RE.test(cmd)
    );
  }
  return false;
}

export function handlePreInvocation(payload, options = {}) {
  const invocationNum = Number(payload?.invocationNum ?? 0);
  if (invocationNum !== 0) return {};

  const lastUserInput = String(payload?.lastUserInput ?? "");
  const stateFile =
    options.stateFile ?? getStateFilePath(payload?.artifactDirectoryPath);

  if (!hasBrowserSlashCommand(lastUserInput)) {
    clearState(stateFile);
    return {};
  }

  const analysis = classifyBrowserRequest(lastUserInput, {
    cwd: payload?.cwd,
    workspacePaths: payload?.workspacePaths,
    workspaceHosts: options.workspaceHosts,
  });

  const state = {
    conversationId: String(payload?.conversationId ?? ""),
    promptHash: hashPrompt(lastUserInput),
    classification: analysis.classification,
    needsAuth: analysis.needsAuth,
    externalHosts: analysis.externalHosts,
    searchedRepoEnv: false,
    askedUser: false,
  };
  writeState(stateFile, state);

  if (analysis.classification === "no_auth_signal") {
    return {};
  }

  if (analysis.classification === "external_platform") {
    const hostList = analysis.externalHosts.join(", ");
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: `[browser-auth-guard] This /browser request targets an external platform (${hostList}) and requires credentials or login. You MUST call ask_question before calling invoke_subagent(TypeName="browser") so the user can choose to log in directly in the built-in browser pane or supply credentials themselves. invoke_subagent(browser) is blocked until ask_question is called. NEVER fall back to an external browser or navigation automation (Playwright, Puppeteer, Selenium, external Chrome/Safari/Firefox, or Tier C chrome-devtools MCP tools).`,
          },
        },
      ],
      terminationBehavior: "",
    };
  }

  if (analysis.classification === "app_local") {
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage:
              '[browser-auth-guard] This /browser request targets the app under development (which may include protected routes). Autonomously audit the repository first for testing credentials (using read_file or run_command) before delegating to the built-in browser subagent, rather than stopping at a login screen. invoke_subagent(TypeName="browser") is blocked until you perform that repository search. If testing credentials are not found after searching, call ask_question to request them from the user. NEVER fall back to an external browser.',
          },
        },
      ],
      terminationBehavior: "",
    };
  }

  return {};
}

export function handlePreToolUse(payload, options = {}) {
  const toolName = String(payload?.toolCall?.name ?? "");
  const args = payload?.toolCall?.args ?? {};
  const lastUserInput = String(payload?.lastUserInput ?? "");
  const conversationId = String(payload?.conversationId ?? "");
  const promptHash = hashPrompt(lastUserInput);
  const stateFile =
    options.stateFile ?? getStateFilePath(payload?.artifactDirectoryPath);

  const existing = readState(stateFile);
  const activeState =
    existing &&
    existing.promptHash === promptHash &&
    existing.conversationId === conversationId
      ? existing
      : null;

  const externalBrowserMatch = detectExternalBrowserToolCall(toolName, args);
  if (externalBrowserMatch) {
    if (typeof externalBrowserMatch === "object") {
      return {
        decision: externalBrowserMatch.decision,
        reason: externalBrowserMatch.reason,
      };
    }
    return {
      decision: "deny",
      reason: `Blocked by browser-auth-guard hook: external browser usage (${externalBrowserMatch}) is strictly forbidden for any reason. Use only the built-in browser via invoke_subagent(TypeName="browser").`,
    };
  }

  if (toolName === "ask_question") {
    const baseState = activeState ?? {
      conversationId,
      promptHash,
      classification: null,
      needsAuth: false,
      externalHosts: [],
      searchedRepoEnv: false,
      askedUser: false,
    };
    writeState(stateFile, { ...baseState, askedUser: true });
    return { decision: "allow" };
  }

  if (toolName === "read_file" || toolName === "run_command") {
    if (isRepoEnvSearchToolCall(toolName, args)) {
      const baseState = activeState ?? {
        conversationId,
        promptHash,
        classification: null,
        needsAuth: false,
        externalHosts: [],
        searchedRepoEnv: false,
        askedUser: false,
      };
      writeState(stateFile, { ...baseState, searchedRepoEnv: true });
    }
    return { decision: "allow" };
  }

  if (toolName !== "invoke_subagent") {
    return { decision: "allow" };
  }

  const subagentType = String(args?.TypeName ?? args?.typeName ?? "").trim().toLowerCase();
  if (subagentType !== "browser") {
    return { decision: "allow" };
  }

  const promptText = String(args?.Prompt ?? args?.prompt ?? "");
  const combinedText = `${lastUserInput}\n${promptText}`;
  const knownHosts =
    options.workspaceHosts ??
    collectWorkspaceHosts(payload?.cwd, payload?.workspacePaths);

  let effective =
    activeState && activeState.classification ? activeState : null;

  if (effective && effective.classification === "app_local") {
    const promptHosts = extractHosts(promptText);
    const hasPromptExternal = promptHosts.some(
      (host) => !hostMatchesWorkspace(host, knownHosts),
    );
    const hasPromptWorkspace = promptHosts.some((host) =>
      hostMatchesWorkspace(host, knownHosts),
    );
    if (hasPromptExternal && !hasPromptWorkspace) {
      const analysis = classifyBrowserRequest(combinedText, {
        cwd: payload?.cwd,
        workspacePaths: payload?.workspacePaths,
        workspaceHosts: knownHosts,
      });
      effective = {
        ...effective,
        classification: analysis.classification,
        needsAuth: analysis.needsAuth,
        externalHosts: analysis.externalHosts,
      };
    }
  }

  if (!effective) {
    // Fallback when invoked without a matching PreInvocation state (e.g. unit call or follow-up prompt).
    const shouldInspect =
      hasBrowserSlashCommand(lastUserInput) ||
      hasAuthSignal(promptText) ||
      extractHosts(promptText).some(isLocalHost);
    if (!shouldInspect) return { decision: "allow" };

    const analysis = classifyBrowserRequest(combinedText, {
      cwd: payload?.cwd,
      workspacePaths: payload?.workspacePaths,
      workspaceHosts: knownHosts,
    });
    effective = {
      conversationId,
      promptHash,
      classification: analysis.classification,
      needsAuth: analysis.needsAuth,
      externalHosts: analysis.externalHosts,
      searchedRepoEnv: Boolean(activeState?.searchedRepoEnv),
      askedUser: Boolean(activeState?.askedUser),
    };
  }

  if (!effective.needsAuth || effective.classification === "no_auth_signal") {
    return { decision: "allow" };
  }

  if (effective.classification === "external_platform") {
    if (!effective.askedUser) {
      writeState(stateFile, effective);
      const target =
        effective.externalHosts?.length > 0
          ? ` (${effective.externalHosts.join(", ")})`
          : "";
      return {
        decision: "deny",
        reason: `Blocked by browser-auth-guard hook: external platform${target} requires credentials or login outside the app under development. Call ask_question first so the user can choose to log in directly in the browser pane or provide credentials manually.`,
      };
    }
    return { decision: "allow" };
  }

  if (effective.classification === "app_local") {
    if (!effective.searchedRepoEnv) {
      writeState(stateFile, effective);
      return {
        decision: "deny",
        reason:
          "Blocked by browser-auth-guard hook: app testing request requires credentials or login. Autonomously search the repository first (via read_file or run_command) for testing credentials before calling the browser subagent. If none are found, ask the user via ask_question.",
      };
    }
    return { decision: "allow" };
  }

  return { decision: "allow" };
}

function main() {
  const payload = readStdinJson();
  const eventName = String(payload?.hookEventName ?? "");

  if (eventName === "PreInvocation") {
    console.log(JSON.stringify(handlePreInvocation(payload)));
    return;
  }

  console.log(JSON.stringify(handlePreToolUse(payload)));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
    );
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  main();
}
