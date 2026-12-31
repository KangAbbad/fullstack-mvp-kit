import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const POLICY_MD_MAX_BYTES = 8192;

describe("plugin.json integrity", () => {
  const manifestPath = join(ROOT, "plugin.json");

  it("exists and is valid JSON with required fields", () => {
    assert.ok(existsSync(manifestPath), "plugin.json must exist");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

    for (const field of [
      "name",
      "displayName",
      "version",
      "description",
      "logo",
      "license",
      "repository",
    ]) {
      assert.equal(
        typeof manifest[field],
        "string",
        `plugin.json.${field} must be a string`,
      );
      assert.ok(
        manifest[field].trim().length > 0,
        `plugin.json.${field} must be non-empty`,
      );
    }

    assert.match(
      manifest.name,
      /^[a-z0-9-]+$/,
      "plugin.json.name must be kebab-case",
    );
    assert.match(
      manifest.version,
      /^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i,
      "plugin.json.version must follow SemVer",
    );
    assert.ok(
      Array.isArray(manifest.suggestedPrompts) &&
        manifest.suggestedPrompts.length > 0,
      "plugin.json.suggestedPrompts must be a non-empty array",
    );
  });

  it("references an existing logo asset", () => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const logoPath = resolve(ROOT, manifest.logo);
    assert.ok(existsSync(logoPath), `Logo file not found at ${manifest.logo}`);
  });

  it("contains only official Antigravity v1 plugin schema top-level keys", () => {
    const allowedKeys = new Set([
      "$schema",
      "name",
      "displayName",
      "display_name",
      "description",
      "version",
      "disabled",
      "logo",
      "suggestedPrompts",
      "suggested_prompts",
      "skills",
      "author",
      "homepage",
      "repository",
      "license",
      "keywords",
      "extensions",
    ]);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const unknownKeys = Object.keys(manifest).filter(
      (key) => !allowedKeys.has(key),
    );
    assert.deepEqual(
      unknownKeys,
      [],
      `plugin.json contains unrecognized top-level keys: ${unknownKeys.join(", ")}`,
    );
    assert.equal(
      manifest.$schema,
      "https://antigravity.google/schemas/v1/plugin.json",
    );
  });

  it("points repository and homepage to KangAbbad/fullstack-mvp-kit", () => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(
      manifest.repository,
      "https://github.com/KangAbbad/fullstack-mvp-kit",
    );
    assert.equal(
      manifest.homepage,
      "https://github.com/KangAbbad/fullstack-mvp-kit",
    );
  });
});

describe("hooks.json integrity", () => {
  const hooksPath = join(ROOT, "hooks.json");

  it("is valid JSON and references existing hook scripts", () => {
    assert.ok(existsSync(hooksPath), "hooks.json must exist");
    const hooksConfig = JSON.parse(readFileSync(hooksPath, "utf8"));

    for (const [guardName, expectedMatcher, expectedScript] of [
      ["safety-guard", "run_command", "./hooks/safety-guard.mjs"],
      ["edit-guard", "edit_file|write_file", "./hooks/edit-guard.mjs"],
      ["swarm-guard", "swarm_wait|swarm", "./hooks/swarm-guard.mjs"],
      [
        "browser-auth-guard",
        "invoke_subagent|ask_question|read_file|run_command|call_mcp_tool",
        "./hooks/browser-auth-guard.mjs",
      ],
    ]) {
      assert.ok(hooksConfig[guardName], `${guardName} entry must exist`);
      const preToolUse = hooksConfig[guardName].PreToolUse;
      assert.ok(
        Array.isArray(preToolUse) && preToolUse.length > 0,
        `${guardName}.PreToolUse must be non-empty`,
      );

      const matcherEntry = preToolUse.find(
        (entry) => entry.matcher === expectedMatcher,
      );
      assert.ok(
        matcherEntry,
        `${guardName}.PreToolUse must contain a ${expectedMatcher} matcher`,
      );
      assert.ok(
        Array.isArray(matcherEntry.hooks) && matcherEntry.hooks.length > 0,
      );

      for (const hook of matcherEntry.hooks) {
        assert.equal(hook.type, "command");
        assert.equal(typeof hook.command, "string");
        const match = hook.command.match(/\bnode\s+(\.\/[^\s]+)/);
        assert.ok(
          match,
          `Expected node script path in command: ${hook.command}`,
        );
        assert.equal(
          match[1],
          expectedScript,
          `Expected ${guardName} hook script to be ${expectedScript}`,
        );
        const scriptPath = resolve(ROOT, match[1]);
        assert.ok(existsSync(scriptPath), `Hook script not found: ${match[1]}`);
      }
    }

    assert.ok(hooksConfig["stop-guard"], "stop-guard entry must exist");
    const stopHooks = hooksConfig["stop-guard"].Stop;
    assert.ok(
      Array.isArray(stopHooks) && stopHooks.length > 0,
      "Stop must be non-empty",
    );
    for (const hook of stopHooks) {
      assert.equal(hook.type, "command");
      const match = hook.command.match(/\bnode\s+(\.\/[^\s]+)/);
      assert.ok(match, `Expected node script path in command: ${hook.command}`);
      assert.ok(
        existsSync(resolve(ROOT, match[1])),
        `Hook script not found: ${match[1]}`,
      );
    }

    assert.ok(
      hooksConfig["update-notifier"],
      "update-notifier entry must exist",
    );
    const sessionStartHooks = hooksConfig["update-notifier"].SessionStart;
    assert.ok(
      Array.isArray(sessionStartHooks) && sessionStartHooks.length > 0,
      "SessionStart must be non-empty",
    );

    for (const hook of sessionStartHooks) {
      assert.equal(hook.type, "command");
      assert.equal(typeof hook.command, "string");
      const match = hook.command.match(/\bnode\s+(\.\/[^\s]+)/);
      assert.ok(match, `Expected node script path in command: ${hook.command}`);
      const scriptPath = resolve(ROOT, match[1]);
      assert.ok(
        existsSync(scriptPath),
        `SessionStart hook script not found: ${match[1]}`,
      );
    }
  });
});

describe("rules/AGENTS.md constraints", () => {
  const agentsPath = join(ROOT, "rules", "AGENTS.md");

  it("exists, is non-empty, and stays at or below 8 KB (8192 bytes)", () => {
    assert.ok(existsSync(agentsPath), "rules/AGENTS.md must exist");
    const stats = statSync(agentsPath);
    assert.ok(stats.size > 0, "rules/AGENTS.md must not be empty");
    assert.ok(
      stats.size <= POLICY_MD_MAX_BYTES,
      `rules/AGENTS.md is ${stats.size} bytes, exceeding ${POLICY_MD_MAX_BYTES} bytes (8 KB)`,
    );
  });

  it("keeps all plugin/rules/*.md files at or below 8 KB (8192 bytes)", () => {
    const rulesDir = join(ROOT, "rules");
    for (const entry of readdirSync(rulesDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const stats = statSync(join(rulesDir, entry.name));
      assert.ok(
        stats.size <= POLICY_MD_MAX_BYTES,
        `rules/${entry.name} is ${stats.size} bytes, exceeding ${POLICY_MD_MAX_BYTES} bytes (8 KB)`,
      );
    }
  });

  it("references domain skills that exist in skills/", () => {
    const content = readFileSync(agentsPath, "utf8");
    const matches = [...content.matchAll(/skills\/([a-z0-9-]+)\/SKILL\.md/g)];
    assert.ok(
      matches.length >= 4,
      "Expected at least 4 on-demand domain skill pointers",
    );

    for (const [, skillDir] of matches) {
      const skillFile = join(ROOT, "skills", skillDir, "SKILL.md");
      assert.ok(
        existsSync(skillFile),
        `Referenced skill missing: skills/${skillDir}/SKILL.md`,
      );
    }
  });

  it("includes ADR, Principle-First SOP, and Docs & Phrasing Verification Gate rules", () => {
    const content = readFileSync(agentsPath, "utf8");
    assert.match(content, /Architecture Decision Records \(ADR\)/);
    assert.match(content, /docs\/adr\//);
    assert.match(content, /Principle-First SOP Authoring/);
    assert.match(content, /Docs & Phrasing Verification Gate/);
    assert.match(content, /lint:docs/);
  });

  it("bundles always-on rules/swarm-model-routing.md inside the plugin", () => {
    const routingRulePath = join(ROOT, "rules", "swarm-model-routing.md");
    assert.ok(
      existsSync(routingRulePath),
      "rules/swarm-model-routing.md must exist",
    );
    const content = readFileSync(routingRulePath, "utf8");
    assert.match(content, /^trigger:\s*always_on$/m);
    assert.match(content, /skills\/swarm\/SKILL\.md/);
    assert.match(content, /swarm-guard\.mjs/);
    assert.doesNotMatch(
      content,
      /\/Users\//,
      "plugin rules must stay portable across machines",
    );
  });
});

describe("skills/ frontmatter integrity", () => {
  const skillsRoot = join(ROOT, "skills");
  const skillDirs = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  it("contains bundled skills without deprecated mvp-migrate", () => {
    assert.ok(
      skillDirs.length >= 13,
      `Expected at least 13 skills, found ${skillDirs.length}`,
    );
    assert.ok(
      !skillDirs.includes("mvp-migrate"),
      "Deprecated mvp-migrate skill must not exist in plugin/skills/",
    );
  });

  for (const dir of skillDirs) {
    it(`skills/${dir}/SKILL.md has valid YAML frontmatter with name and description`, () => {
      const skillPath = join(skillsRoot, dir, "SKILL.md");
      assert.ok(existsSync(skillPath), `Missing SKILL.md in skills/${dir}`);

      const content = readFileSync(skillPath, "utf8");
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      assert.ok(
        fmMatch,
        `skills/${dir}/SKILL.md must begin with YAML frontmatter`,
      );

      const frontmatter = fmMatch[1];
      assert.match(
        frontmatter,
        /^name:\s*\S+/m,
        `skills/${dir}/SKILL.md missing frontmatter name`,
      );
      assert.match(
        frontmatter,
        /^description:\s*\S+/m,
        `skills/${dir}/SKILL.md missing frontmatter description`,
      );

      const totalBytes = Buffer.byteLength(content, "utf8");
      assert.ok(
        totalBytes <= POLICY_MD_MAX_BYTES,
        `skills/${dir}/SKILL.md is ${totalBytes} bytes, exceeding the ${POLICY_MD_MAX_BYTES}-byte (8 KB) hard cap`,
      );
    });
  }
});

describe("plugin content & link integrity", () => {
  const REPO_ROOT = resolve(ROOT, "..");

  function walkFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === ".git" ||
        entry.name === "tests"
      )
        continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...walkFiles(full));
      } else if (entry.isFile() && /\.(md|json|mjs|js)$/i.test(entry.name)) {
        out.push(full);
      }
    }
    return out.sort();
  }

  it('contains zero VITE_SUPABASE_* instructions, zero action:"channel", and zero 13px contradictions', () => {
    const pluginFiles = walkFiles(ROOT);
    const viteSupabaseHits = [];
    const channelActionHits = [];
    const thirteenPxHits = [];

    for (const file of pluginFiles) {
      const content = readFileSync(file, "utf8");
      const rel = file.slice(ROOT.length + 1);
      if (/VITE_SUPABASE_/i.test(content)) viteSupabaseHits.push(rel);
      if (/action\s*:\s*["']channel["']/i.test(content))
        channelActionHits.push(rel);
      if (/\b13px\b/i.test(content)) thirteenPxHits.push(rel);
    }

    assert.deepEqual(
      viteSupabaseHits,
      [],
      `Found VITE_SUPABASE_* in plugin/: ${viteSupabaseHits.join(", ")}`,
    );
    assert.deepEqual(
      channelActionHits,
      [],
      `Found action:"channel" in plugin/: ${channelActionHits.join(", ")}`,
    );
    assert.deepEqual(
      thirteenPxHits,
      [],
      `Found 13px floor contradiction in plugin/: ${thirteenPxHits.join(", ")}`,
    );
  });

  it("contains zero dead relative or root-slash markdown links across plugin/", () => {
    const mdFiles = walkFiles(ROOT).filter((file) => file.endsWith(".md"));
    const broken = [];

    for (const file of mdFiles) {
      const rel = file.slice(ROOT.length + 1);
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      let fence = null;

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const fenceMatch = line.match(/^\s*(```+|~~~+)/);
        if (fenceMatch) {
          const marker = fenceMatch[1][0];
          if (!fence) fence = marker;
          else if (fence === marker) fence = null;
          continue;
        }
        if (fence) continue;

        const stripped = line.replace(/`[^`]*`/g, "");
        for (const match of stripped.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
          const rawTarget = match[1].trim();
          const cleanTarget = rawTarget.split("#")[0].split("?")[0].trim();
          if (
            !cleanTarget ||
            /^(https?:|mailto:|tel:|#)/i.test(cleanTarget) ||
            cleanTarget.startsWith("//") ||
            /[{}<>]|\bNNNN\b/.test(cleanTarget)
          ) {
            continue;
          }

          if (cleanTarget.startsWith("/")) {
            const targetPath = resolve(REPO_ROOT, cleanTarget.slice(1));
            if (!existsSync(targetPath)) {
              broken.push(`${rel}:${i + 1} -> ${rawTarget}`);
            }
          } else {
            const targetPath = resolve(dirname(file), cleanTarget);
            if (!existsSync(targetPath)) {
              broken.push(`${rel}:${i + 1} -> ${rawTarget}`);
            }
          }
        }
      }
    }

    assert.deepEqual(
      broken,
      [],
      `Found broken links in plugin/: ${broken.join("; ")}`,
    );
  });

  it("keeps hooks free of template/, mvp-migrate, and old fullstack-mvp repo URLs", () => {
    const hookFiles = walkFiles(join(ROOT, "hooks"));
    for (const file of hookFiles) {
      const content = readFileSync(file, "utf8");
      const rel = file.slice(ROOT.length + 1);
      assert.doesNotMatch(content, /template\//, `${rel} references template/`);
      assert.doesNotMatch(
        content,
        /mvp-migrate/,
        `${rel} references mvp-migrate`,
      );
      assert.doesNotMatch(
        content,
        /KangAbbad\/fullstack-mvp(?:\/|["'\s`]|$)/,
        `${rel} references legacy KangAbbad/fullstack-mvp URL`,
      );
    }
  });

  it("bundles portable mcp_config.json and pre-built setup-wizard MCP app", () => {
    const mcpConfigPath = join(ROOT, "mcp_config.json");
    assert.ok(existsSync(mcpConfigPath), "plugin/mcp_config.json must exist");
    const raw = readFileSync(mcpConfigPath, "utf8");
    assert.doesNotMatch(raw, /\/Users\//, "mcp_config.json must stay portable");
    const cfg = JSON.parse(raw);
    const server = cfg?.mcpServers?.["setup-wizard"];
    assert.ok(server, "mcpServers.setup-wizard entry must exist");
    assert.equal(server.command, "/bin/sh");
    assert.ok(
      server.args.some((a) => a.includes("${PLUGIN_ROOT}/mcp/run-setup-server.sh")),
      "setup-wizard must reference ${PLUGIN_ROOT}/mcp/run-setup-server.sh",
    );
    assert.ok(
      server.args.some((a) => a.includes("${PLUGIN_DATA}")),
      "setup-wizard must pass ${PLUGIN_DATA}",
    );
    assert.ok(
      existsSync(join(ROOT, "mcp", "run-setup-server.sh")),
      "plugin/mcp/run-setup-server.sh must exist",
    );
    assert.ok(
      existsSync(join(ROOT, "mcp", "setup-server.mjs")),
      "plugin/mcp/setup-server.mjs must exist",
    );
    const htmlPath = join(ROOT, "mcp", "setup-wizard.html");
    assert.ok(existsSync(htmlPath), "plugin/mcp/setup-wizard.html must exist");
    const htmlSize = statSync(htmlPath).size;
    assert.ok(htmlSize > 500 && htmlSize < 10 * 1024 * 1024);
    assert.doesNotMatch(
      readFileSync(htmlPath, "utf8"),
      /\/Users\//,
      "setup-wizard.html must not contain absolute machine paths",
    );
  });
});
