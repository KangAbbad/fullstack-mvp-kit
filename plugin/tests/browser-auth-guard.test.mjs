import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  classifyBrowserRequest,
  detectExternalBrowserToolCall,
  getStateFilePath,
  handlePreInvocation,
  handlePreToolUse,
  isRepoEnvSearchToolCall,
  readState,
} from "../hooks/browser-auth-guard.mjs";

const HOOK_SCRIPT = resolve(import.meta.dirname, "../hooks/browser-auth-guard.mjs");

function runHookCli(payload) {
  const stdout = execFileSync(process.execPath, [HOOK_SCRIPT], {
    input: JSON.stringify(payload),
    encoding: "utf8",
  });
  return JSON.parse(stdout.trim());
}

describe("browser-auth-guard", () => {
  let tempDir;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "browser-auth-guard-test-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe("classifyBrowserRequest", () => {
    it("returns no_auth_signal only for external public sites without auth keywords", () => {
      const result = classifyBrowserRequest(
        "/browser buka https://developer.mozilla.org dan baca dokumentasi",
        { workspaceHosts: [] },
      );
      assert.equal(result.classification, "no_auth_signal");
      assert.equal(result.needsAuth, false);
    });

    it("classifies app_local /browser requests without auth keywords as requiring env audit", () => {
      const result = classifyBrowserRequest(
        "/browser uji perubahan Drawer di http://localhost:3760/deliveries",
        { workspaceHosts: [] },
      );
      assert.equal(result.classification, "app_local");
      assert.equal(result.needsAuth, true);
    });

    it("classifies localhost login requests as app_local", () => {
      const result = classifyBrowserRequest(
        "/browser login ke http://localhost:3000/admin dan cek dashboard",
        { workspaceHosts: [] },
      );
      assert.equal(result.classification, "app_local");
      assert.equal(result.needsAuth, true);
    });

    it("classifies workspace-configured domain login as app_local", () => {
      writeFileSync(
        join(tempDir, "wrangler.jsonc"),
        JSON.stringify({ routes: [{ pattern: "app.myproject.id/*" }] }),
        "utf8",
      );
      const result = classifyBrowserRequest(
        "/browser masuk ke https://app.myproject.id/dashboard",
        { cwd: tempDir },
      );
      assert.equal(result.classification, "app_local");
      assert.equal(result.needsAuth, true);
    });

    it("classifies external domain login requests as external_platform", () => {
      const result = classifyBrowserRequest(
        "/browser login ke https://github.com/settings/tokens",
        { workspaceHosts: ["app.myproject.id"] },
      );
      assert.equal(result.classification, "external_platform");
      assert.equal(result.needsAuth, true);
      assert.deepEqual(result.externalHosts, ["github.com"]);
    });

    it("ignores code filenames when detecting external hosts", () => {
      const result = classifyBrowserRequest(
        "/browser uji login di fitur auth.ts dan dashboard.tsx",
        { workspaceHosts: [] },
      );
      assert.equal(result.classification, "app_local");
      assert.equal(result.needsAuth, true);
      assert.deepEqual(result.externalHosts, []);
    });
  });

  describe("isRepoEnvSearchToolCall", () => {
    it("recognizes read_file on env and seed files", () => {
      assert.equal(
        isRepoEnvSearchToolCall("read_file", { Path: "/repo/.env.local" }),
        true,
      );
      assert.equal(
        isRepoEnvSearchToolCall("read_file", { Path: "/repo/apps/api/.dev.vars" }),
        true,
      );
      assert.equal(
        isRepoEnvSearchToolCall("read_file", { Path: "/repo/src/db/seed.ts" }),
        true,
      );
      assert.equal(
        isRepoEnvSearchToolCall("read_file", { Path: "/repo/README.md" }),
        false,
      );
    });

    it("recognizes run_command searching env or seed credentials", () => {
      assert.equal(
        isRepoEnvSearchToolCall("run_command", {
          CommandLine: "rg TEST_EMAIL .env*",
        }),
        true,
      );
      assert.equal(
        isRepoEnvSearchToolCall("run_command", {
          CommandLine: "ls -la .env* apps/web/.env*",
        }),
        true,
      );
      assert.equal(
        isRepoEnvSearchToolCall("run_command", { CommandLine: "git status" }),
        false,
      );
    });
  });

  describe("PreInvocation + PreToolUse state machine", () => {
    it("allows public external non-auth /browser request immediately without injecting steps", () => {
      const lastUserInput = "/browser baca docs di https://example.com/guide";
      const pre = handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-1",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });
      assert.deepEqual(pre, {});

      const gate = handlePreToolUse({
        conversationId: "conv-1",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: "Open https://example.com/guide" },
        },
      });
      assert.equal(gate.decision, "allow");
    });

    it("blocks localhost /browser QA on routes like /deliveries even without explicit login keyword until repo env audit", () => {
      const lastUserInput =
        "/browser uji perubahan Drawer di http://localhost:3760/deliveries";
      const pre = handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-1b",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });
      assert.equal(pre.injectSteps?.length, 1);
      assert.match(
        pre.injectSteps[0].systemMessage.systemMessage,
        /Autonomously audit the repository first/i,
      );

      const denied = handlePreToolUse({
        conversationId: "conv-1b",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt: "Open http://localhost:3760/deliveries and test Drawer",
          },
        },
      });
      assert.equal(denied.decision, "deny");

      handlePreToolUse({
        conversationId: "conv-1b",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "read_file",
          args: { Path: "/repo/.env.local" },
        },
      });

      const allowed = handlePreToolUse({
        conversationId: "conv-1b",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt: "Open http://localhost:3760/deliveries and test Drawer",
          },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("blocks app_local /browser until agent autonomously searches repo env, without leaking env filenames", () => {
      const lastUserInput = "/browser uji login di http://localhost:5173/admin";
      const pre = handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-2",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      assert.equal(pre.injectSteps?.length, 1);
      const msg = pre.injectSteps[0].systemMessage.systemMessage;
      assert.match(msg, /Autonomously audit the repository first/i);
      assert.doesNotMatch(msg, /\.env\b/i);
      assert.doesNotMatch(msg, /TEST_EMAIL|TEST_PASSWORD/i);

      // First attempt to invoke browser directly is denied
      const denied = handlePreToolUse({
        conversationId: "conv-2",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: "Log in to admin dashboard" },
        },
      });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /Autonomously search the repository first/i);

      // Agent searches repo autonomously
      const searchAllow = handlePreToolUse({
        conversationId: "conv-2",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "run_command",
          args: { CommandLine: "grep -i test .env.local" },
        },
      });
      assert.equal(searchAllow.decision, "allow");

      // Now invoke_subagent(browser) is allowed
      const allowed = handlePreToolUse({
        conversationId: "conv-2",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: "Log in to admin dashboard" },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("blocks external_platform /browser until ask_question is called", () => {
      const lastUserInput =
        "/browser masuk ke https://supabase.com/dashboard dan cek tabel";
      const pre = handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-3",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });
      assert.equal(pre.injectSteps?.length, 1);
      assert.match(
        pre.injectSteps[0].systemMessage.systemMessage,
        /ask_question/i,
      );

      // Even if agent searches repo env, external platform still requires ask_question
      handlePreToolUse({
        conversationId: "conv-3",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "read_file",
          args: { Path: "/repo/.env" },
        },
      });

      const denied = handlePreToolUse({
        conversationId: "conv-3",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt: "Open supabase.com dashboard and log in",
          },
        },
      });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /external platform/i);

      // Agent asks user via ask_question
      const askAllow = handlePreToolUse({
        conversationId: "conv-3",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "ask_question",
          args: { questions: [] },
        },
      });
      assert.equal(askAllow.decision, "allow");

      // Now invoke_subagent(browser) is allowed
      const allowed = handlePreToolUse({
        conversationId: "conv-3",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt: "Open supabase.com dashboard and log in",
          },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("clears stale state on a non-/browser turn and skips invocationNum > 0", () => {
      const stateFile = getStateFilePath(tempDir);
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-4",
        artifactDirectoryPath: tempDir,
        lastUserInput: "/browser login https://github.com",
      });
      assert.ok(readState(stateFile));

      // Follow-up invocation in same turn keeps state untouched
      handlePreInvocation({
        invocationNum: 1,
        conversationId: "conv-4",
        artifactDirectoryPath: tempDir,
        lastUserInput: "/browser login https://github.com",
      });
      assert.ok(readState(stateFile));

      // New turn without /browser clears state
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-4",
        artifactDirectoryPath: tempDir,
        lastUserInput: "tolong rapikan fungsi helper ini",
      });
      assert.equal(readState(stateFile), null);
    });

    it("does not affect non-browser subagents", () => {
      const result = handlePreToolUse({
        conversationId: "conv-5",
        artifactDirectoryPath: tempDir,
        lastUserInput: "/browser login https://github.com",
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "research", Prompt: "Search repo" },
        },
      });
      assert.equal(result.decision, "allow");
    });

    it("unblocks external_platform on follow-up turn without /browser after ask_question (no deadlock)", () => {
      const lastUserInput = "Gunakan built in browser bukan playwright";
      const prompt =
        "Open https://docs.google.com/presentation/d/abc/edit. If Google asks you to sign in, pause immediately.";

      // PreInvocation clears state because this follow-up turn has no /browser
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-followup-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      const denied = handlePreToolUse({
        conversationId: "conv-followup-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: prompt },
        },
      });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /external platform \(docs\.google\.com\)/i);

      handlePreToolUse({
        conversationId: "conv-followup-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "ask_question",
          args: { questions: [] },
        },
      });

      const allowed = handlePreToolUse({
        conversationId: "conv-followup-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: prompt },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("allows proactive ask_question before first browser call on follow-up turn without /browser", () => {
      const lastUserInput = "Lanjutkan di built-in browser";
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-proactive-ask",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      handlePreToolUse({
        conversationId: "conv-proactive-ask",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "ask_question",
          args: { questions: [] },
        },
      });

      const allowed = handlePreToolUse({
        conversationId: "conv-proactive-ask",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt:
              "Open https://docs.google.com/presentation/d/abc/edit. If asked to sign in, pause.",
          },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("unblocks app_local on follow-up turn without /browser after repo env search", () => {
      const lastUserInput = "Coba cek lagi lewat panel browser";
      const prompt = "Open http://localhost:3760/deliveries and test Drawer";
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-followup-local",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      const denied = handlePreToolUse({
        conversationId: "conv-followup-local",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: prompt },
        },
      });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /Autonomously search the repository first/i);

      handlePreToolUse({
        conversationId: "conv-followup-local",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "read_file",
          args: { Path: "/repo/.env.local" },
        },
      });

      const allowed = handlePreToolUse({
        conversationId: "conv-followup-local",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: prompt },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("reclassifies URL-less /browser request to external_platform when subagent prompt targets only external host", () => {
      const lastUserInput =
        "Semua yang tidak bisa dilakukan via API/CLI, gunakan /browser interaktif.";
      const prompt =
        "Open https://docs.google.com/presentation/d/abc/edit. If Google asks you to sign in, pause.";

      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-reclassify-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      const denied = handlePreToolUse({
        conversationId: "conv-reclassify-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: prompt },
        },
      });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /external platform \(docs\.google\.com\)/i);

      handlePreToolUse({
        conversationId: "conv-reclassify-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "ask_question",
          args: { questions: [] },
        },
      });

      const allowed = handlePreToolUse({
        conversationId: "conv-reclassify-ext",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: prompt },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("reclassifies URL-less /browser request to no_auth_signal for external public site without auth cues", () => {
      const lastUserInput = "Gunakan /browser untuk membaca referensi";
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-reclassify-public",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      const allowed = handlePreToolUse({
        conversationId: "conv-reclassify-public",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt: "Open https://developer.mozilla.org/en-US/docs/Web/API",
          },
        },
      });
      assert.equal(allowed.decision, "allow");
    });

    it("keeps app_local strict when subagent prompt references both localhost and an external docs URL", () => {
      const lastUserInput = "Gunakan /browser untuk uji aplikasi";
      handlePreInvocation({
        invocationNum: 0,
        conversationId: "conv-mixed-hosts",
        artifactDirectoryPath: tempDir,
        lastUserInput,
      });

      const denied = handlePreToolUse({
        conversationId: "conv-mixed-hosts",
        artifactDirectoryPath: tempDir,
        lastUserInput,
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "browser",
            Prompt:
              "Open http://localhost:3760/deliveries and compare layout behavior against https://developer.mozilla.org",
          },
        },
      });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /Autonomously search the repository first/i);
    });

    it("works end-to-end over CLI stdin/stdout JSON contract", () => {
      const pre = runHookCli({
        hookEventName: "PreInvocation",
        invocationNum: 0,
        conversationId: "conv-cli",
        artifactDirectoryPath: tempDir,
        lastUserInput: "/browser login ke https://stripe.com/dashboard",
      });
      assert.equal(pre.injectSteps?.length, 1);

      const denied = runHookCli({
        hookEventName: "PreToolUse",
        conversationId: "conv-cli",
        artifactDirectoryPath: tempDir,
        lastUserInput: "/browser login ke https://stripe.com/dashboard",
        toolCall: {
          name: "invoke_subagent",
          args: { TypeName: "browser", Prompt: "Login to stripe.com" },
        },
      });
      assert.equal(denied.decision, "deny");
    });
  });

  describe("built-in browser only enforcement", () => {
    it("applies 3-tier default-deny policy to chrome-devtools MCP and denies other external browser MCPs", () => {
      // Tier A: read-only diagnostics allowed
      for (const tool of [
        "performance_start_trace",
        "performance_stop_trace",
        "performance_analyze_insight",
        "take_heapsnapshot",
        "lighthouse_audit",
        "get_console_message",
        "list_console_messages",
        "get_css_styles",
        "list_pages",
        "take_snapshot",
        "take_screenshot",
      ]) {
        const res = handlePreToolUse({
          conversationId: "conv-mcp-a",
          artifactDirectoryPath: tempDir,
          lastUserInput: "audit LCP",
          toolCall: {
            name: "call_mcp_tool",
            args: { ServerName: "chrome-devtools", ToolName: tool },
          },
        });
        assert.equal(res.decision, "allow", `Expected Tier A allow for ${tool}`);
      }

      // Tier B: secret-adjacent / runtime inspection requires force_ask
      for (const tool of [
        "list_network_requests",
        "get_network_request",
        "select_page",
        "set_logpoints",
        "emulate",
      ]) {
        const res = handlePreToolUse({
          conversationId: "conv-mcp-b",
          artifactDirectoryPath: tempDir,
          lastUserInput: "inspect network",
          toolCall: {
            name: "call_mcp_tool",
            args: { ServerName: "chrome-devtools", ToolName: tool },
          },
        });
        assert.equal(res.decision, "force_ask", `Expected Tier B force_ask for ${tool}`);
        assert.match(res.reason, /Tier B/i);
      }

      // Tier C and unknown future tools: denied (fail-closed)
      for (const tool of [
        "navigate_page",
        "new_page",
        "click",
        "fill",
        "evaluate_script",
        "upload_file",
        "brand_new_future_tool",
        "",
      ]) {
        const res = handlePreToolUse({
          conversationId: "conv-mcp-c",
          artifactDirectoryPath: tempDir,
          lastUserInput: "cek halaman http://localhost:3000",
          toolCall: {
            name: "call_mcp_tool",
            args: { ServerName: "chrome-devtools", ToolName: tool },
          },
        });
        assert.equal(res.decision, "deny", `Expected Tier C deny for ${tool}`);
        assert.match(res.reason, /Tier C/i);
      }

      for (const serverName of [
        "playwright",
        "puppeteer",
        "selenium-mcp",
        "browser-use",
      ]) {
        const res = handlePreToolUse({
          conversationId: "conv-mcp",
          artifactDirectoryPath: tempDir,
          lastUserInput: "cek halaman http://localhost:3000",
          toolCall: {
            name: "call_mcp_tool",
            args: { ServerName: serverName, ToolName: "navigate_page" },
          },
        });
        assert.equal(res.decision, "deny", `Expected deny for ${serverName}`);
        assert.match(res.reason, /built-in browser/i);
      }

      const safeMcp = handlePreToolUse({
        conversationId: "conv-mcp",
        artifactDirectoryPath: tempDir,
        lastUserInput: "cek tabel",
        toolCall: {
          name: "call_mcp_tool",
          args: { ServerName: "supabase", ToolName: "list_tables" },
        },
      });
      assert.equal(safeMcp.decision, "allow");
    });

    it("blocks external browser CLIs, binaries, macOS open -a, xdg-open URLs, and inline Playwright/Puppeteer scripts", () => {
      for (const cmd of [
        "npx playwright test",
        "pnpm exec playwright open http://localhost:3000",
        "playwright screenshot http://localhost:3000 out.png",
        "google-chrome --headless http://localhost:3000",
        "chromium http://localhost:3000",
        'open -a "Google Chrome" http://localhost:3000',
        "open -a Safari https://docs.google.com",
        "xdg-open http://localhost:3000",
        "open http://localhost:3000",
        'node -e "const { chromium } = require(\'playwright\'); chromium.launch()"',
        'python3 -c "from playwright.sync_api import sync_playwright"',
        "chromedriver --port=9515",
      ]) {
        const res = handlePreToolUse({
          conversationId: "conv-cmd",
          artifactDirectoryPath: tempDir,
          lastUserInput: "uji tampilan UI",
          toolCall: {
            name: "run_command",
            args: { CommandLine: cmd },
          },
        });
        assert.equal(res.decision, "deny", `Expected deny for: ${cmd}`);
        assert.match(res.reason, /built-in browser/i);
      }
    });

    it("allows benign commands that merely mention playwright or chrome in text, grep, git, or heredocs", () => {
      for (const cmd of [
        'grep -rn "playwright" plugin/',
        'git commit -m "docs: forbid playwright and chrome-devtools"',
        "cat <<'EOF'\nnpx playwright open http://localhost:3000\nEOF",
        "npm run test:plugin",
        "npm run ui:capture",
        "npm run test:e2e",
        "node scripts/capture-ui.mjs",
        "open /Users/kangabbad/Documents/report.pdf",
      ]) {
        assert.equal(
          detectExternalBrowserToolCall("run_command", { CommandLine: cmd }),
          null,
          `Expected allow for: ${cmd}`,
        );
      }
    });
  });
});
