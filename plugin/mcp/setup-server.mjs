#!/usr/bin/env node

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { evaluateRubricWithJev } from "../scripts/eval-judgment.mjs";
import {
  readPluginSecrets,
  readSetupConfig,
  resolvePluginDataDir,
  resolveTypesafeApiKey,
  writePluginSecrets,
  writeSetupConfig,
} from "../scripts/secret-store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, "..");
const APP_URI = "ui://fullstack-mvp-kit/setup-wizard.html";
const APP_MIME = "text/html;profile=mcp-app";
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function getPluginVersion() {
  const manifest = readJsonSafe(join(PLUGIN_ROOT, "plugin.json"));
  return typeof manifest?.version === "string" ? manifest.version : "0.0.0";
}

function getRubricsConfig() {
  const cfg = readJsonSafe(join(PLUGIN_ROOT, "policy", "judgment-rubrics.json"));
  return {
    endpoint:
      typeof cfg?.endpoint === "string"
        ? cfg.endpoint
        : "https://api.typesafe.ai/v1/systemone",
    defaultModel:
      typeof cfg?.defaultModel === "string" ? cfg.defaultModel : "jev-latest",
    rubrics: Array.isArray(cfg?.rubrics) ? cfg.rubrics : [],
  };
}

export function getSetupStatus({ dataDir, env = process.env } = {}) {
  const resolvedDir = resolvePluginDataDir(dataDir);
  const keyInfo = resolveTypesafeApiKey({ dataDir: resolvedDir, env });
  const secrets = readPluginSecrets(resolvedDir);
  const setupCfg = readSetupConfig(resolvedDir);
  const registry = readJsonSafe(join(PLUGIN_ROOT, "policy", "rules-registry.json"));
  const rubricsCfg = getRubricsConfig();
  const rules = Array.isArray(registry?.rules) ? registry.rules : [];
  const gaps = rules.filter((r) => r?.status === "gap").length;

  return {
    configured: keyInfo.source !== "unset",
    source: keyInfo.source,
    maskedKey: keyInfo.masked,
    hasStoredKey:
      typeof secrets?.TYPESAFE_API_KEY === "string" &&
      secrets.TYPESAFE_API_KEY.trim().length > 0,
    pluginVersion: getPluginVersion(),
    rulesCount: rules.length,
    maxGaps:
      typeof registry?.ratchetBaseline?.maxGaps === "number"
        ? registry.ratchetBaseline.maxGaps
        : gaps,
    gapsCount: gaps,
    rubricsCount: rubricsCfg.rubrics.length,
    dismissJevReminder: setupCfg.dismissJevReminder,
    jevMode: setupCfg.jevMode,
    storageLocation: "plugin_data/secrets.json (chmod 0600)",
  };
}

export async function testJevConnection({
  dataDir,
  env = process.env,
  fetchImpl,
  timeoutMs = 8000,
} = {}) {
  const keyInfo = resolveTypesafeApiKey({ dataDir, env });
  if (!keyInfo.apiKey) {
    return {
      ok: false,
      status: "UNKNOWN",
      latencyMs: 0,
      model: null,
      reason: "No TYPESAFE_API_KEY configured in environment or plugin storage.",
    };
  }
  const rubricsCfg = getRubricsConfig();
  const verdict = await evaluateRubricWithJev({
    rubric: {
      id: "setup_connectivity_check",
      instructions: "Is the text 'ok' a confirmation word?",
      threshold: 0.5,
      escalateTo: "continue",
    },
    state: "ok",
    apiKey: keyInfo.apiKey,
    endpoint: rubricsCfg.endpoint,
    model: rubricsCfg.defaultModel,
    fetchImpl,
    timeoutMs,
  });

  if (verdict.status === "UNKNOWN") {
    return {
      ok: false,
      status: "UNKNOWN",
      latencyMs: verdict.latencyMs ?? 0,
      model: null,
      reason: verdict.reason || "Connection failed.",
    };
  }

  return {
    ok: true,
    status: "PASS",
    latencyMs: verdict.latencyMs ?? 0,
    model: verdict.model ?? rubricsCfg.defaultModel,
    reason: `Connected to Jev (${verdict.latencyMs ?? 0}ms).`,
  };
}

const TOOL_DEFINITIONS = [
  {
    name: "open_setup_wizard",
    title: "Fullstack MVP Kit Setup",
    description:
      "Open the Fullstack MVP Kit Setup wizard to configure the optional Jev API key and inspect policy guard status.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Fullstack MVP Kit Setup" },
          { type: "global", title: "Fullstack MVP Kit Setup" },
        ],
      },
    },
  },
  {
    name: "app_get_status",
    title: "Get setup status",
    description: "Read non-secret plugin setup status and policy health counts.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "app_save_api_key",
    title: "Save API key",
    description: "Persist TYPESAFE_API_KEY into plugin-local secrets.json (0600).",
    inputSchema: {
      type: "object",
      properties: {
        apiKey: { type: "string", minLength: 1 },
      },
      required: ["apiKey"],
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "app_delete_api_key",
    title: "Delete API key",
    description: "Remove TYPESAFE_API_KEY from plugin-local secrets.json.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "app_test_jev",
    title: "Test Jev connection",
    description: "Verify connectivity against the TypeSafe AI Jev endpoint.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "app_set_reminder",
    title: "Set setup reminder preference",
    description: "Dismiss or re-enable the SessionStart Jev setup reminder.",
    inputSchema: {
      type: "object",
      properties: {
        dismiss: { type: "boolean" },
      },
      required: ["dismiss"],
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "app_set_jev_mode",
    title: "Set Jev runtime mode",
    description:
      "Switch Jev Stop hook evaluation between shadow logging and one-way escalation on FAIL.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["shadow", "escalate"] },
      },
      required: ["mode"],
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
];

function toolJsonResult(text, structuredContent, isError = false) {
  return {
    content: [{ type: "text", text }],
    structuredContent,
    ...(isError ? { isError: true } : {}),
  };
}

function readSetupWizardHtml() {
  const htmlPath = process.env.FULLSTACK_MVP_SETUP_HTML
    ? resolve(process.env.FULLSTACK_MVP_SETUP_HTML)
    : join(HERE, "setup-wizard.html");
  if (!existsSync(htmlPath)) {
    throw new Error(`Setup wizard HTML not found at ${htmlPath}`);
  }
  return readFileSync(htmlPath, "utf8");
}

function summarizeStatusText(status) {
  const keyText = status.configured
    ? `TYPESAFE_API_KEY is configured (${status.source}: ${status.maskedKey}).`
    : "TYPESAFE_API_KEY is not configured yet.";
  return `Fullstack MVP Kit v${status.pluginVersion} Setup. ${keyText} Policy registry: ${status.rulesCount} rules, ${status.gapsCount} gaps, ${status.rubricsCount} Jev shadow rubrics.`;
}

export async function handleRpcMessage(
  message,
  { dataDir, env = process.env, fetchImpl } = {},
) {
  if (!message || typeof message !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, errMsg) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message: errMsg },
  });

  try {
    if (method === "initialize") {
      return ok({
        protocolVersion: params?.protocolVersion ?? DEFAULT_PROTOCOL_VERSION,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: {
          name: "fullstack-mvp-kit-setup",
          version: getPluginVersion(),
        },
      });
    }

    if (method === "ping") {
      return ok({});
    }

    if (method === "tools/list") {
      return ok({ tools: TOOL_DEFINITIONS });
    }

    if (method === "resources/list") {
      return ok({
        resources: [
          {
            uri: APP_URI,
            name: "Fullstack MVP Kit Setup",
            description: "Interactive setup wizard for optional Jev shadow evaluation and policy health.",
            mimeType: APP_MIME,
            _meta: {
              ui: { prefersBorder: false },
            },
          },
        ],
      });
    }

    if (method === "resources/read") {
      if (params?.uri !== APP_URI) {
        return fail(-32002, `Unknown resource URI: ${params?.uri}`);
      }
      return ok({
        contents: [
          {
            uri: APP_URI,
            mimeType: APP_MIME,
            text: readSetupWizardHtml(),
            _meta: {
              ui: { prefersBorder: false },
            },
          },
        ],
      });
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const args = params?.arguments ?? {};
      const resolvedDir = resolvePluginDataDir(dataDir);

      if (toolName === "open_setup_wizard" || toolName === "app_get_status") {
        const status = getSetupStatus({ dataDir: resolvedDir, env });
        return ok(toolJsonResult(summarizeStatusText(status), status));
      }

      if (toolName === "app_save_api_key") {
        const rawKey = typeof args?.apiKey === "string" ? args.apiKey.trim() : "";
        if (!rawKey) {
          const status = getSetupStatus({ dataDir: resolvedDir, env });
          return ok(
            toolJsonResult("API key cannot be empty.", { ...status, error: "API key cannot be empty." }, true),
          );
        }
        const existing = readPluginSecrets(resolvedDir);
        writePluginSecrets(resolvedDir, { ...existing, TYPESAFE_API_KEY: rawKey });
        const cfg = readSetupConfig(resolvedDir);
        if (cfg.dismissJevReminder) {
          writeSetupConfig(resolvedDir, { ...cfg, dismissJevReminder: false });
        }
        const status = getSetupStatus({ dataDir: resolvedDir, env });
        return ok(toolJsonResult("Saved TYPESAFE_API_KEY to plugin data (chmod 0600).", status));
      }

      if (toolName === "app_delete_api_key") {
        const existing = readPluginSecrets(resolvedDir);
        const next = { ...existing };
        delete next.TYPESAFE_API_KEY;
        writePluginSecrets(resolvedDir, next);
        const status = getSetupStatus({ dataDir: resolvedDir, env });
        return ok(toolJsonResult("Removed stored TYPESAFE_API_KEY from plugin data.", status));
      }

      if (toolName === "app_test_jev") {
        const result = await testJevConnection({
          dataDir: resolvedDir,
          env,
          fetchImpl,
        });
        return ok(toolJsonResult(result.reason, result, !result.ok));
      }

      if (toolName === "app_set_reminder") {
        const dismiss = Boolean(args?.dismiss);
        writeSetupConfig(resolvedDir, { dismissJevReminder: dismiss });
        const status = getSetupStatus({ dataDir: resolvedDir, env });
        return ok(
          toolJsonResult(
            dismiss ? "Session reminder dismissed." : "Session reminder enabled.",
            status,
          ),
        );
      }

      if (toolName === "app_set_jev_mode") {
        const mode = args?.mode === "escalate" ? "escalate" : "shadow";
        writeSetupConfig(resolvedDir, { jevMode: mode });
        const status = getSetupStatus({ dataDir: resolvedDir, env });
        return ok(
          toolJsonResult(
            mode === "escalate"
              ? "Jev Stop mode set to one-way escalate on FAIL."
              : "Jev Stop mode set to shadow log only.",
            status,
          ),
        );
      }

      return fail(-32601, `Unknown tool: ${toolName}`);
    }

    if (isNotification) return null;
    return fail(-32601, `Method not found: ${method}`);
  } catch (err) {
    if (isNotification) return null;
    return fail(-32603, err instanceof Error ? err.message : String(err));
  }
}

function parseDataDirArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--data-dir=")) {
      return arg.slice("--data-dir=".length);
    }
    if (arg === "--data-dir" && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return undefined;
}

function startStdioServer() {
  const dataDir = resolvePluginDataDir(parseDataDirArg(process.argv.slice(2)));
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }
    const response = await handleRpcMessage(message, { dataDir });
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  startStdioServer();
}
