import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const ENTRY = resolve(HERE, "mcp-app-src", "setup-wizard.js");
const OUT = resolve(ROOT, "plugin", "mcp", "setup-wizard.html");

const result = await build({
  entryPoints: [ENTRY],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  write: false,
});

const bundledJs = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Fullstack MVP Kit Setup</title>
    <style>
      :root {
        color-scheme: light dark;
      }
      * {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        padding: 20px;
        background: var(--color-background-primary, #f8f9fa);
        color: var(--color-text-primary, #171717);
        font-family: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
        font-size: 14px;
        line-height: 1.5;
      }
      #app {
        max-width: 680px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      h1 {
        margin: 0;
        font-size: 20px;
        font-weight: 650;
        letter-spacing: -0.01em;
      }
      h2 {
        margin: 0 0 10px;
        font-size: 15px;
        font-weight: 600;
      }
      .subtitle {
        margin: 4px 0 0;
        color: var(--color-text-secondary, #525252);
        font-size: 14px;
      }
      .header-meta {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .version {
        font-size: 14px;
        color: var(--color-text-secondary, #525252);
        font-variant-numeric: tabular-nums;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        padding: 3px 10px;
        border-radius: 999px;
        font-size: 14px;
        font-weight: 500;
        border: 1px solid var(--color-border-primary, #d4d4d8);
      }
      .pill-success {
        background: var(--color-background-success, #ecfdf3);
        color: var(--color-text-success, #166534);
        border-color: var(--color-border-success, #bbf7d0);
      }
      .pill-warning {
        background: var(--color-background-warning, #fffbeb);
        color: var(--color-text-warning, #92400e);
        border-color: var(--color-border-warning, #fde68a);
      }
      .pill-muted {
        background: var(--color-background-secondary, #f4f4f5);
        color: var(--color-text-secondary, #525252);
      }
      .card {
        background: var(--color-background-secondary, #ffffff);
        border: 1px solid var(--color-border-primary, #e4e4e7);
        border-radius: 10px;
        padding: 16px;
      }
      .card-compact {
        padding: 12px 16px;
      }
      .card-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      .card-summary {
        cursor: pointer;
        font-weight: 600;
        font-size: 14px;
        user-select: none;
      }
      .steps {
        margin: 10px 0 0;
        padding-left: 20px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        color: var(--color-text-secondary, #404040);
      }
      .link-btn {
        background: none;
        border: none;
        padding: 0;
        color: var(--color-text-info, #1d4ed8);
        font: inherit;
        text-decoration: underline;
        cursor: pointer;
      }
      .label {
        display: block;
        font-weight: 500;
        margin-bottom: 6px;
      }
      .input {
        width: 100%;
        padding: 9px 12px;
        border-radius: 8px;
        border: 1px solid var(--color-border-primary, #d4d4d8);
        background: var(--color-background-primary, #ffffff);
        color: var(--color-text-primary, #171717);
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 14px;
      }
      .input:focus-visible,
      .btn:focus-visible,
      .link-btn:focus-visible {
        outline: 2px solid var(--color-ring-primary, #2563eb);
        outline-offset: 2px;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
      }
      .btn {
        padding: 8px 14px;
        border-radius: 8px;
        border: 1px solid var(--color-border-primary, #d4d4d8);
        background: var(--color-background-primary, #ffffff);
        color: var(--color-text-primary, #171717);
        font: inherit;
        font-weight: 500;
        cursor: pointer;
      }
      .btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .btn-primary {
        background: var(--color-background-inverse, #171717);
        color: var(--color-text-inverse, #ffffff);
        border-color: var(--color-background-inverse, #171717);
      }
      .btn-danger {
        color: var(--color-text-danger, #b91c1c);
        border-color: var(--color-border-danger, #fecaca);
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
      }
      @media (max-width: 520px) {
        .grid {
          grid-template-columns: 1fr;
        }
      }
      .metric {
        padding: 10px 12px;
        border-radius: 8px;
        background: var(--color-background-primary, #f4f4f5);
        border: 1px solid var(--color-border-secondary, var(--color-border-primary, #e4e4e7));
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .metric-label {
        font-size: 14px;
        color: var(--color-text-secondary, #525252);
      }
      .metric-value {
        font-size: 18px;
        font-weight: 650;
        font-variant-numeric: tabular-nums;
      }
      .hint {
        margin: 10px 0 0;
        font-size: 14px;
        color: var(--color-text-secondary, #525252);
      }
      .mono {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .muted {
        color: var(--color-text-secondary, #525252);
      }
      .checkbox-row {
        display: flex;
        align-items: center;
        gap: 10px;
        cursor: pointer;
        font-size: 14px;
      }
      .banner {
        padding: 10px 14px;
        border-radius: 8px;
        border: 1px solid var(--color-border-primary, #d4d4d8);
        font-size: 14px;
      }
      .banner-success {
        background: var(--color-background-success, #ecfdf3);
        color: var(--color-text-success, #166534);
        border-color: var(--color-border-success, #bbf7d0);
      }
      .banner-warning {
        background: var(--color-background-warning, #fffbeb);
        color: var(--color-text-warning, #92400e);
        border-color: var(--color-border-warning, #fde68a);
      }
      .banner-danger {
        background: var(--color-background-danger, #fef2f2);
        color: var(--color-text-danger, #991b1b);
        border-color: var(--color-border-danger, #fecaca);
      }
      .banner-info {
        background: var(--color-background-info, #eff6ff);
        color: var(--color-text-info, #1e40af);
        border-color: var(--color-border-info, #bfdbfe);
      }
    </style>
  </head>
  <body>
    <div id="app"></div>
    <script type="module">${bundledJs}</script>
  </body>
</html>
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html, "utf8");
console.log(`Built ${OUT} (${Buffer.byteLength(html, "utf8")} bytes)`);
