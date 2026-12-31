import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SECRETS_FILE = "secrets.json";
const SETUP_CONFIG_FILE = "setup-config.json";

export function resolvePluginDataDir(explicitDir) {
  if (typeof explicitDir === "string" && explicitDir.trim()) {
    return explicitDir.trim();
  }
  if (typeof process.env.PLUGIN_DATA === "string" && process.env.PLUGIN_DATA.trim()) {
    return process.env.PLUGIN_DATA.trim();
  }
  return join(homedir(), ".gemini", "antigravity", "plugin_data", "fullstack-mvp-kit");
}

export function maskApiKey(key) {
  const trimmed = String(key ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length < 8) return "****";
  return `${trimmed.slice(0, 3)}...${trimmed.slice(-4)}`;
}

function readJsonFile(filePath) {
  try {
    if (!existsSync(filePath)) return {};
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function readPluginSecrets(dataDir) {
  const dir = resolvePluginDataDir(dataDir);
  return readJsonFile(join(dir, SECRETS_FILE));
}

export function writePluginSecrets(dataDir, secrets) {
  const dir = resolvePluginDataDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = join(dir, SECRETS_FILE);
  const clean = secrets && typeof secrets === "object" && !Array.isArray(secrets) ? secrets : {};
  writeFileSync(filePath, `${JSON.stringify(clean, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Ignore chmod failures on filesystems that do not support POSIX bits.
  }
  return filePath;
}

export function normalizeJevMode(mode) {
  return mode === "escalate" ? "escalate" : "shadow";
}

export function readSetupConfig(dataDir) {
  const dir = resolvePluginDataDir(dataDir);
  const raw = readJsonFile(join(dir, SETUP_CONFIG_FILE));
  return {
    dismissJevReminder: Boolean(raw.dismissJevReminder),
    jevMode: normalizeJevMode(raw.jevMode),
  };
}

export function writeSetupConfig(dataDir, config) {
  const dir = resolvePluginDataDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = join(dir, SETUP_CONFIG_FILE);
  const prev = readSetupConfig(dir);
  const next = {
    dismissJevReminder:
      config?.dismissJevReminder !== undefined
        ? Boolean(config.dismissJevReminder)
        : prev.dismissJevReminder,
    jevMode:
      config?.jevMode !== undefined
        ? normalizeJevMode(config.jevMode)
        : prev.jevMode,
  };
  writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return filePath;
}

export function resolveTypesafeApiKey({ dataDir, env = process.env } = {}) {
  const envKey = typeof env?.TYPESAFE_API_KEY === "string" ? env.TYPESAFE_API_KEY.trim() : "";
  if (envKey) {
    return {
      apiKey: envKey,
      source: "env",
      masked: maskApiKey(envKey),
    };
  }
  const secrets = readPluginSecrets(dataDir);
  const storedKey =
    typeof secrets?.TYPESAFE_API_KEY === "string" ? secrets.TYPESAFE_API_KEY.trim() : "";
  if (storedKey) {
    return {
      apiKey: storedKey,
      source: "plugin_data",
      masked: maskApiKey(storedKey),
    };
  }
  return {
    apiKey: "",
    source: "unset",
    masked: "",
  };
}
