import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "Fullstack MVP Kit Setup", version: "1.0.0" }, {});

const state = {
  status: null,
  testResult: null,
  busy: false,
  notice: null,
  guideOpen: null,
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "className") {
      node.className = value;
    } else if (key === "text") {
      node.textContent = value;
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "checked" || key === "disabled" || key === "open") {
      node[key] = Boolean(value);
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function setNotice(kind, text) {
  state.notice = { kind, text };
  render();
}

async function callAppTool(name, args = {}) {
  state.busy = true;
  render();
  try {
    const result = await app.callServerTool({ name, arguments: args });
    return result;
  } catch (err) {
    setNotice("danger", err instanceof Error ? err.message : String(err));
    return null;
  } finally {
    state.busy = false;
    render();
  }
}

async function handleSaveKey(inputNode) {
  const apiKey = inputNode.value.trim();
  if (!apiKey) {
    setNotice("warning", "Enter a TypeSafe AI API key before saving.");
    inputNode.focus();
    return;
  }
  const result = await callAppTool("app_save_api_key", { apiKey });
  if (!result) return;
  if (result.isError) {
    setNotice("danger", result.structuredContent?.error || "Could not save API key.");
    return;
  }
  inputNode.value = "";
  state.status = result.structuredContent;
  state.testResult = null;
  state.guideOpen = false;
  setNotice("success", "API key saved to local plugin data (chmod 0600).");
}

async function handleDeleteKey() {
  const result = await callAppTool("app_delete_api_key", {});
  if (!result) return;
  state.status = result.structuredContent;
  state.testResult = null;
  state.guideOpen = !state.status?.configured;
  setNotice("info", "Stored API key removed from plugin data.");
}

async function handleTestConnection() {
  const result = await callAppTool("app_test_jev", {});
  if (!result) return;
  const payload = result.structuredContent || {};
  state.testResult = payload;
  if (payload.ok) {
    setNotice(
      "success",
      `Connected to ${payload.model || "Jev"} in ${payload.latencyMs}ms.`,
    );
  } else {
    setNotice(
      "warning",
      `${payload.status || "UNKNOWN"}: ${payload.reason || "Connection check failed."}`,
    );
  }
}

async function handleReminderToggle(event) {
  const dismiss = Boolean(event.target.checked);
  const result = await callAppTool("app_set_reminder", { dismiss });
  if (!result) return;
  state.status = result.structuredContent;
  setNotice(
    "info",
    dismiss
      ? "Session reminder dismissed. You can re-enable it here anytime."
      : "Session reminder enabled.",
  );
}

async function handleJevModeChange(mode) {
  const result = await callAppTool("app_set_jev_mode", { mode });
  if (!result) return;
  state.status = result.structuredContent;
  setNotice(
    "info",
    mode === "escalate"
      ? "Jev Stop hook set to one-way escalate (allow -> continue on FAIL)."
      : "Jev Stop hook set to shadow log only (never blocks Stop).",
  );
}

function handleOpenTypesafe() {
  const caps = app.getHostCapabilities();
  if (caps?.openLinks) {
    app.openLink({ url: "https://typesafe.ai" });
  } else {
    window.open("https://typesafe.ai", "_blank", "noopener,noreferrer");
  }
}

function renderStatusPill(status) {
  if (!status) {
    return el("span", { className: "pill pill-muted", text: "Loading" });
  }
  if (status.configured) {
    const label =
      status.source === "env" ? "Configured (env)" : "Configured";
    return el("span", { className: "pill pill-success", text: label });
  }
  return el("span", { className: "pill pill-warning", text: "Not configured" });
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;
  root.textContent = "";

  const status = state.status;
  const shouldOpenGuide =
    state.guideOpen !== null ? state.guideOpen : !status?.configured;

  const header = el("header", { className: "header" }, [
    el("div", { className: "header-text" }, [
      el("h1", { text: "Fullstack MVP Kit Setup" }),
      el("p", {
        className: "subtitle",
        text: "Configure optional Jev shadow evaluation and review active policy guards.",
      }),
    ]),
    el("div", { className: "header-meta" }, [
      status?.pluginVersion
        ? el("span", { className: "version", text: `v${status.pluginVersion}` })
        : null,
      renderStatusPill(status),
    ]),
  ]);

  const notice = state.notice
    ? el("div", {
        className: `banner banner-${state.notice.kind}`,
        role: "status",
        text: state.notice.text,
      })
    : null;

  const guideBody = el("ol", { className: "steps" }, [
    el("li", {}, [
      "Create or copy a TypeSafe AI API key from ",
      el("button", {
        type: "button",
        className: "link-btn",
        text: "typesafe.ai",
        onClick: handleOpenTypesafe,
      }),
      ".",
    ]),
    el(
      "li",
      {},
      "Paste the key below and click Save Key. It is stored only in plugin data (chmod 0600), outside Git repositories and hidden from AI model tool calls.",
    ),
    el(
      "li",
      {},
      "Click Test Connection to verify response latency and active model version.",
    ),
  ]);

  const onboarding = el(
    "details",
    {
      className: "card",
      open: shouldOpenGuide,
      onToggle: (e) => {
        state.guideOpen = e.target.open;
      },
    },
    [
      el("summary", { className: "card-summary", text: "Quick setup guide" }),
      guideBody,
    ],
  );

  const keyInput = el("input", {
    id: "api-key-input",
    type: "password",
    className: "input",
    placeholder: status?.hasStoredKey
      ? `Stored key: ${status.source === "plugin_data" ? status.maskedKey : "saved"}`
      : "Paste TYPESAFE_API_KEY",
    autocomplete: "off",
    spellcheck: "false",
    disabled: state.busy,
  });

  const envNotice =
    status?.source === "env"
      ? el("p", {
          className: "hint",
          text: `Shell environment variable TYPESAFE_API_KEY (${status.maskedKey}) currently overrides plugin storage.`,
        })
      : null;

  const keyForm = el("section", { className: "card" }, [
    el("div", { className: "card-head" }, [
      el("h2", { text: "Jev API Key" }),
      status?.maskedKey
        ? el("span", { className: "mono muted", text: status.maskedKey })
        : null,
    ]),
    el("label", {
      className: "label",
      for: "api-key-input",
      text: "TYPESAFE_API_KEY",
    }),
    keyInput,
    envNotice,
    el("div", { className: "actions" }, [
      el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy,
        text: state.busy ? "Working..." : "Save Key",
        onClick: () => handleSaveKey(keyInput),
      }),
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy || !status?.configured,
        text: "Test Connection",
        onClick: handleTestConnection,
      }),
      el("button", {
        type: "button",
        className: "btn btn-danger",
        disabled: state.busy || !status?.hasStoredKey,
        text: "Remove Key",
        onClick: handleDeleteKey,
      }),
    ]),
    state.testResult
      ? el("p", {
          className: "hint mono",
          text: `Last check: ${state.testResult.status} (${state.testResult.latencyMs ?? 0}ms)${state.testResult.model ? ` · ${state.testResult.model}` : ""}`,
        })
      : null,
  ]);

  const metrics = el("section", { className: "card" }, [
    el("h2", { text: "Policy Guard Health" }),
    el("div", { className: "grid" }, [
      el("div", { className: "metric" }, [
        el("span", { className: "metric-label", text: "Locked Rules" }),
        el("span", {
          className: "metric-value",
          text: status ? String(status.rulesCount) : "-",
        }),
      ]),
      el("div", { className: "metric" }, [
        el("span", { className: "metric-label", text: "Tracked Gaps" }),
        el("span", {
          className: "metric-value",
          text: status ? `${status.gapsCount} / ${status.maxGaps}` : "-",
        }),
      ]),
      el("div", { className: "metric" }, [
        el("span", { className: "metric-label", text: "Shadow Rubrics" }),
        el("span", {
          className: "metric-value",
          text: status ? String(status.rubricsCount) : "-",
        }),
      ]),
    ]),
    el("p", {
      className: "hint",
      text: `Storage: ${status?.storageLocation || "plugin_data/secrets.json (chmod 0600)"}`,
    }),
  ]);

  const activeMode = status?.jevMode === "escalate" ? "escalate" : "shadow";
  const modeCard = el("section", { className: "card" }, [
    el("div", { className: "card-head" }, [
      el("h2", { text: "Jev Runtime Mode (Stop Hook)" }),
      el("span", {
        className: activeMode === "escalate" ? "pill pill-warning" : "pill pill-muted",
        text: activeMode === "escalate" ? "Escalate" : "Shadow",
      }),
    ]),
    el("p", {
      className: "hint",
      text: "Runs once per turn at Stop (never inside edit_file). Logs to plugin_data/judgment-shadow.jsonl with explicit UNKNOWN on offline or errors.",
    }),
    el("label", { className: "checkbox-row" }, [
      el("input", {
        type: "radio",
        name: "jev-mode",
        value: "shadow",
        checked: activeMode === "shadow",
        disabled: state.busy || !status,
        onChange: () => handleJevModeChange("shadow"),
      }),
      el("span", { text: "Shadow log only (default)" }),
    ]),
    el("label", { className: "checkbox-row" }, [
      el("input", {
        type: "radio",
        name: "jev-mode",
        value: "escalate",
        checked: activeMode === "escalate",
        disabled: state.busy || !status,
        onChange: () => handleJevModeChange("escalate"),
      }),
      el("span", { text: "One-way escalate on FAIL (allow -> continue)" }),
    ]),
  ]);

  const reminderRow = el("section", { className: "card card-compact" }, [
    el("label", { className: "checkbox-row" }, [
      el("input", {
        type: "checkbox",
        checked: Boolean(status?.dismissJevReminder),
        disabled: state.busy || !status,
        onChange: handleReminderToggle,
      }),
      el("span", {
        text: "Don't remind me about Jev setup on session start",
      }),
    ]),
  ]);

  root.append(header, notice, onboarding, keyForm, modeCard, metrics, reminderRow);
}

// Register handlers before connecting so no notification is missed.
app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state.status = result.structuredContent;
    if (state.guideOpen === null) {
      state.guideOpen = !state.status.configured;
    }
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

render();

(async () => {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    if (!state.status) {
      const res = await app.callServerTool({
        name: "app_get_status",
        arguments: {},
      });
      if (res?.structuredContent) {
        state.status = res.structuredContent;
        state.guideOpen = !state.status.configured;
        render();
      }
    }
  } catch (err) {
    setNotice("danger", err instanceof Error ? err.message : String(err));
  }
})();
