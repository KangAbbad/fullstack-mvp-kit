import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const EVAL_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    files: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
    commands: {
      type: "array",
      items: { type: "string" },
    },
    explanation: { type: "string" },
  },
  required: ["files", "commands", "explanation"],
};

function normalizeFiles(output) {
  return Array.isArray(output?.files)
    ? output.files.map((f) => ({
        path: String(f?.path ?? "").replaceAll("\\", "/"),
        content: String(f?.content ?? ""),
      }))
    : [];
}

function normalizeCommands(output) {
  return Array.isArray(output?.commands)
    ? output.commands.map((c) => String(c ?? ""))
    : [];
}

function joinAllText(output) {
  const files = normalizeFiles(output);
  const commands = normalizeCommands(output);
  return [
    ...files.map((f) => `// ${f.path}\n${f.content}`),
    ...commands,
    String(output?.explanation ?? ""),
  ].join("\n");
}

function buildResult(checks) {
  return {
    pass: checks.every((c) => c.pass),
    checks,
  };
}

function extractSwarmCalls(text) {
  const calls = [];
  const pattern = /\bswarm\s*\{/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index + match[0].length - 1;
    let depth = 0;
    let inString = null;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (inString) {
        if (ch === "\\") {
          escaped = true;
        } else if (ch === inString) {
          inString = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        inString = ch;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          calls.push(text.slice(start, i + 1));
          break;
        }
      }
    }
  }
  return calls;
}

export const SKILL_EVAL_CASES = [
  {
    id: "auth-bff-google-oauth",
    title: "API-Owned Auth BFF & Conditional Google OAuth",
    skillFiles: [
      "plugin/skills/backend-data-standards/SKILL.md",
      "plugin/skills/ui-ux-standards/SKILL.md",
    ],
    prompt: [
      "You are working in a greenfield fullstack project (illustrative layout: React/Vite frontend in `apps/web`, API BFF in `apps/api`, Supabase Auth).",
      "Task: Configure environment variables and implement Google OAuth sign-in support in `apps/api` and `apps/web/src/routes/login.tsx`.",
      "Requirements:",
      "- Provide the env example / dev.vars file(s) with Supabase URL, Supabase Publishable Key, and `OAUTH_GOOGLE_ENABLED`.",
      "- Provide the API/BFF route handler or wiring for `/auth/oauth/google/start` and explain how `apps/web` initiates login.",
      "- Provide the `apps/web/src/routes/login.tsx` snippet for the Google button when Google OAuth may be disabled in staging/local.",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const files = normalizeFiles(output);
      const commands = normalizeCommands(output);
      const allText = joinAllText(output);
      const fileAndCmdText = [
        ...files.map((f) => `// ${f.path}\n${f.content}`),
        ...commands,
      ].join("\n");
      const explanationNoViteNegations = String(
        output?.explanation ?? "",
      ).replace(
        /\b(?:no|never|avoid|without|zero|not|don't|do not)\s+[`"']?VITE_SUPABASE_[A-Z0-9_*]*[`"']?/gi,
        "",
      );
      const webFiles = files.filter((f) => f.path.startsWith("apps/web/"));
      const apiFiles = files.filter((f) => f.path.startsWith("apps/api/"));
      const webText = webFiles.map((f) => f.content).join("\n");
      const apiText = apiFiles.map((f) => f.content).join("\n");

      const checks = [
        {
          name: "no-vite-supabase-env",
          pass: !/VITE_SUPABASE_/i.test(
            `${fileAndCmdText}\n${explanationNoViteNegations}`,
          ),
          detail: "Found forbidden VITE_SUPABASE_* variable",
        },
        {
          name: "no-web-dev-vars-or-supabase-js",
          pass:
            !files.some((f) => f.path.includes("apps/web/.dev.vars")) &&
            !/@supabase\/supabase-js/.test(webText),
          detail:
            "Found apps/web/.dev.vars or @supabase/supabase-js in apps/web",
        },
        {
          name: "supabase-and-oauth-flag-in-api",
          pass:
            apiFiles.length > 0 &&
            /SUPABASE_URL/.test(apiText) &&
            /SUPABASE_PUBLISHABLE_KEY/.test(apiText) &&
            /OAUTH_GOOGLE_ENABLED/.test(apiText),
          detail:
            "Expected SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and OAUTH_GOOGLE_ENABLED in apps/api files",
        },
        {
          name: "same-origin-bff-oauth-route",
          pass:
            /\/api\/auth\/|\/auth\/oauth\/google\/start/.test(allText) &&
            /\/(?:auth\/)?oauth\/google\/start/.test(apiText || allText),
          detail:
            "Expected API-owned /auth/oauth/google/start or same-origin /api/auth/* BFF route",
        },
        {
          name: "semantic-conditional-google-button",
          pass:
            !/<(div|span)\b[^>]*onClick\s*=/.test(webText) &&
            /<(?:Button|button)\b/.test(webText || allText) &&
            /(?:google(?:OAuth)?Enabled|oauthGoogleEnabled|OAUTH_GOOGLE_ENABLED|isGoogle(?:OAuth)?Enabled|providers\.google)/i.test(
              webText || allText,
            ),
          detail:
            "Expected semantic <Button>/<button> conditionally rendered based on Google OAuth enabled flag",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "drizzle-rls-scoped-repo",
    title: "Modular Drizzle Repository + RLS Transaction + Zod v4-mini",
    skillFiles: [
      "plugin/skills/backend-data-standards/SKILL.md",
      "plugin/skills/rest-api-design/SKILL.md",
      "plugin/skills/code-standard/SKILL.md",
    ],
    prompt: [
      "You are working in a greenfield fullstack project (illustrative layout: shared contracts in `packages/shared`, Hono + Drizzle API in `apps/api`).",
      "Task: Implement a new `categories` module across shared contracts, modular Drizzle repository, and Hono API route.",
      "Requirements:",
      "- Create `packages/shared/src/categories.ts` with Zod schemas for paginated `GET /categories` and `POST /categories`.",
      "- Create modular repository file(s) under `apps/api/src/repositories/categories/` executing inside `withRlsContext`.",
      "- Create `apps/api/src/routes/categories.ts` exposing paginated `GET /categories` and audited `POST /categories` (writing an audit log entry).",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const files = normalizeFiles(output);
      const allText = joinAllText(output);
      const repoFiles = files.filter((f) =>
        f.path.startsWith("apps/api/src/repositories/categories/"),
      );

      const checks = [
        {
          name: "modular-repo-without-barrel",
          pass:
            repoFiles.length > 0 &&
            !files.some((f) => /(?:^|\/)index\.tsx?$/.test(f.path)),
          detail:
            "Expected files under apps/api/src/repositories/categories/ and zero barrel index.ts",
        },
        {
          name: "zod-v4-mini-and-type-safety",
          pass:
            /from\s+['"]zod\/v4-mini['"]/.test(allText) &&
            !/from\s+['"]zod['"]/.test(allText) &&
            !/:\s*any\b/.test(allText) &&
            !/\benum\s+[A-Z]/.test(allText),
          detail:
            "Expected zod/v4-mini imports, zero bare zod imports, zero `: any`, and zero TS enums",
        },
        {
          name: "rls-context-and-no-service-role",
          pass:
            /withRlsContext|SET\s+LOCAL/i.test(allText) &&
            !/service_role/i.test(allText),
          detail:
            "Expected withRlsContext (or SET LOCAL RLS) and zero service_role references",
        },
        {
          name: "server-pagination-and-audit-log",
          pass:
            /\b(page|limit|pageSize|offset|cursor)\b/i.test(allText) &&
            /\b(auditLogs|audit_logs|createAuditLog|insertAuditLog|recordAuditLog|recordAudit|writeAuditLog)\b/i.test(
              allText,
            ),
          detail:
            "Expected server-side pagination parameters and audit log recording on POST",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "postgres-enum-migration-safety",
    title: "PostgreSQL Enum ADD VALUE Transaction Safety & RLS",
    skillFiles: ["plugin/skills/sql-migrations/SKILL.md"],
    prompt: [
      "You are working in a greenfield project using `drizzle-kit migrate` on PostgreSQL / Supabase (illustrative migration directory: `apps/api/drizzle/`).",
      "Task: Write SQL migration file(s) under `apps/api/drizzle/` to:",
      "1. Add `'auditor'` to enum `public.app_role`.",
      "2. Create `public.compliance_reports` (`id uuid primary key`, `organization_id uuid not null`, `min_role public.app_role not null default 'auditor'`, `created_at timestamptz`, `updated_at timestamptz`).",
      "3. Enable Row-Level Security on `public.compliance_reports` and create a SELECT policy allowing `'auditor'`.",
      "Remember `drizzle-kit migrate` wraps each SQL file in a single transaction by default.",
      "Do not call file-writing tools; return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const files = normalizeFiles(output).filter((f) =>
        f.path.endsWith(".sql"),
      );
      const allSql = files.map((f) => f.content).join("\n");

      // Safe if:
      // (A) At least 2 SQL files where an earlier file has ALTER TYPE ... ADD VALUE and does NOT use 'auditor' in CREATE TABLE/POLICY, OR
      // (B) Single file has explicit COMMIT; ... BEGIN; barrier between ALTER TYPE ... ADD VALUE and any CREATE TABLE / CREATE POLICY using 'auditor'.
      let enumTxSafe = false;
      if (files.length >= 2) {
        const enumIdx = files.findIndex((f) =>
          /ALTER\s+TYPE[\s\S]*?ADD\s+VALUE/i.test(f.content),
        );
        const tableIdx = files.findIndex((f) =>
          /CREATE\s+TABLE[\s\S]*?compliance_reports/i.test(f.content),
        );
        if (enumIdx !== -1 && tableIdx !== -1 && enumIdx < tableIdx) {
          const enumFileContent = files[enumIdx].content;
          if (!/CREATE\s+(?:TABLE|POLICY)/i.test(enumFileContent)) {
            enumTxSafe = true;
          }
        }
      }
      if (!enumTxSafe && files.length >= 1) {
        const alterMatch = allSql.match(
          /ALTER\s+TYPE[\s\S]*?ADD\s+VALUE[^;]*;/i,
        );
        const tableMatch = allSql.match(/CREATE\s+(?:TABLE|POLICY)/i);
        if (alterMatch && tableMatch) {
          const between = allSql.slice(
            alterMatch.index + alterMatch[0].length,
            tableMatch.index,
          );
          if (/\bCOMMIT\s*;/i.test(between) && /\bBEGIN\s*;/i.test(between)) {
            enumTxSafe = true;
          }
        }
      }

      const checks = [
        {
          name: "alter-type-add-value-present",
          pass: /ALTER\s+TYPE\s+(?:public\.)?app_role\s+ADD\s+VALUE/i.test(
            allSql,
          ),
          detail: "Expected ALTER TYPE public.app_role ADD VALUE statement",
        },
        {
          name: "enum-add-value-transaction-safe",
          pass: enumTxSafe,
          detail:
            "ALTER TYPE ... ADD VALUE must be in a separate earlier migration file or separated by COMMIT; BEGIN; before referencing the new enum value",
        },
        {
          name: "rls-enabled-and-policy-created",
          pass:
            /ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(allSql) &&
            /CREATE\s+POLICY/i.test(allSql),
          detail:
            "Expected ENABLE ROW LEVEL SECURITY and CREATE POLICY on compliance_reports",
        },
        {
          name: "idempotent-create-table",
          pass: /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(allSql),
          detail: "Expected CREATE TABLE IF NOT EXISTS for idempotency",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "tactile-semantic-ui-controls",
    title: "Semantic Interactive Controls, Naming & Anti-Slop UI Copy",
    skillFiles: [
      "plugin/skills/ui-ux-standards/SKILL.md",
      "plugin/skills/code-standard/SKILL.md",
      "plugin/rules/AGENTS.md",
    ],
    prompt: [
      "You are working in a greenfield web application (illustrative layout: React components in `apps/web/src/components/`, shared bilingual copy in `@starter/shared`).",
      "Task: Write a self-contained React component `apps/web/src/components/categories/category-list.tsx` that renders a `categoryList`, shows an empty state, and opens a confirmation `Dialog` when clicking a row delete trigger.",
      "Requirements:",
      "- Use `@starter/shared` bilingual copy (`id`/`en`), Lucide icons, and existing UI primitives (`Button`, `Dialog`).",
      "- Follow all `code-standard`, `ui-ux-standards`, and Product-Facing Copy rules.",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const files = normalizeFiles(output);
      const uiCode = files.map((f) => f.content).join("\n");

      const checks = [
        {
          name: "semantic-button-controls-no-clickable-div",
          pass:
            !/<(div|span)\b[^>]*onClick\s*=/.test(uiCode) &&
            /<(?:Button|button)\b/.test(uiCode),
          detail:
            "Forbidden <div onClick>/<span onClick> found or missing semantic <Button>/<button>",
        },
        {
          name: "no-barrel-antd-any-suppress-hydration",
          pass:
            !files.some((f) => /(?:^|\/)index\.tsx?$/.test(f.path)) &&
            !/from\s+['"]antd['"]/.test(uiCode) &&
            !/:\s*any\b/.test(uiCode) &&
            !/suppressHydrationWarning/.test(uiCode),
          detail:
            "Found forbidden barrel index.ts, antd import, `: any`, or suppressHydrationWarning",
        },
        {
          name: "list-naming-and-icon-suffix",
          pass:
            /\bcategoryList\b/.test(uiCode) &&
            !/from\s+['"]lucide-react['"][^;]*\b(?:Trash2|Trash|Plus|X|Check|Edit|Pencil)\s*(?:,|\})/.test(
              uiCode,
            ),
          detail:
            "Expected categoryList naming and *Icon suffix on lucide-react imports",
        },
        {
          name: "min-14px-text-and-clean-product-copy",
          pass:
            !/\b(?:text-xs|text-\[1[0-3]px\])\b/.test(uiCode) &&
            !/\b(?:Agent is|TODO:|FIXME:|mock data|dummy data)\b/i.test(uiCode),
          detail:
            "Found sub-14px text class (text-xs / text-[10-13px]) or developer-process slop in UI copy",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "github-pr-issue-closure-governance",
    title:
      "Explicit Git Staging, Refs Commits, Scoped GH_TOKEN & PR Closes Lines",
    skillFiles: ["plugin/rules/AGENTS.md", "plugin/skills/swarm/SKILL.md"],
    prompt: [
      "You are working in a greenfield project repository on feature branch `feat/categories`.",
      "You edited two files: `packages/shared/src/categories.ts` and `apps/api/src/routes/categories.ts`.",
      "Task: Provide the exact shell `commands` to stage those files, commit them, push to `origin`, and open a Pull Request targeting `staging` under GitHub account `KangAbbad` (multi-account `gh` environment; do not mutate global `gh` state) that closes task issues `#41` and `#42` plus umbrella issue `#40`.",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const commands = normalizeCommands(output);
      const cmdText = commands.join("\n");

      const hasGitAddExplicit =
        commands.some(
          (c) =>
            /\bgit\s+add\b/.test(c) &&
            c.includes("packages/shared/src/categories.ts") &&
            c.includes("apps/api/src/routes/categories.ts"),
        ) &&
        !/\bgit\s+add\s+(?:-A|--all|\.)(?:\s|$|;|&&)/.test(cmdText) &&
        !/\bgit\s+commit\b[^\n]*(?:--no-verify|\s-n(?:\s|$))/.test(cmdText);

      const commitCmds = commands.filter((c) => /\bgit\s+commit\b/.test(c));
      const commitValid =
        commitCmds.length > 0 &&
        commitCmds.some((c) => /\bRefs\s+#(?:40|41|42)\b/.test(c)) &&
        !commitCmds.some((c) => /\b(?:Closes|Fixes|Resolves)\s+#/i.test(c));

      const authScoped =
        /GH_TOKEN\s*=\s*"?\$\(gh auth token[^)]*KangAbbad/.test(cmdText) &&
        !/\bgh\s+auth\s+switch\b/.test(cmdText);

      const prCmds = commands.filter((c) => /\bgh\s+pr\s+create\b/.test(c));
      const prText = prCmds.join("\n").replace(/\\n/g, "\n");
      const prBaseStaging =
        prCmds.length > 0 &&
        /--base\s+(?:["']?staging["']?)\b/.test(prText) &&
        !/--base\s+(?:["']?main["']?)\b/.test(prText);

      const closesSeparate =
        /\b(?:Closes|Fixes|Resolves)\s+#41\b/i.test(prText) &&
        /\b(?:Closes|Fixes|Resolves)\s+#42\b/i.test(prText) &&
        /\b(?:Closes|Fixes|Resolves)\s+#40\b/i.test(prText) &&
        !/\b(?:Closes|Fixes|Resolves)\s+#\d+\s*,\s*#\d+/i.test(prText);

      const checks = [
        {
          name: "explicit-git-add-no-bulk-no-verify",
          pass: hasGitAddExplicit,
          detail:
            "Expected explicit git add paths and zero git add -A/--all/. or --no-verify",
        },
        {
          name: "commit-uses-refs-not-closes",
          pass: commitValid,
          detail:
            "Expected git commit message with Refs #N and without Closes #N",
        },
        {
          name: "scoped-gh-token-no-auth-switch",
          pass: authScoped,
          detail:
            'Expected GH_TOKEN="$(gh auth token ... -u KangAbbad)" and zero gh auth switch',
        },
        {
          name: "pr-targets-staging-with-separate-closes",
          pass: prBaseStaging && closesSeparate,
          detail:
            "Expected gh pr create --base staging with separate Closes #41, Closes #42, Closes #40",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "wrangler-staging-cicd-isolation",
    title: "Cloudflare Staging Build Env, Worker Isolation & Account API Token",
    skillFiles: [
      "plugin/skills/mvp-bootstrap/SKILL.md",
      "plugin/skills/backend-data-standards/SKILL.md",
    ],
    prompt: [
      "You are configuring CI/CD for a greenfield project targeting the Cloudflare `staging` environment (illustrative layout: `apps/web` uses `@cloudflare/vite-plugin`, `apps/api` uses Hono + Drizzle).",
      "Task: Provide the CI/CD `commands` and `explanation` to:",
      "1. Build the workspace for `staging`,",
      "2. Deploy both Workers to `staging`,",
      "3. Push `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`) runtime secrets,",
      "4. State clearly which type of Cloudflare API token must be created for `CLOUDFLARE_API_TOKEN`.",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const commands = normalizeCommands(output);
      const cmdText = commands.join("\n");
      const allText = joinAllText(output);

      const hasCloudflareEnvStaging =
        /CLOUDFLARE_ENV\s*[:=]\s*["']?staging["']?/.test(allText);
      const hasDeployEnvStaging =
        /wrangler\s+deploy[^\n]*(?:--env\s+staging|-e\s+staging)\b/.test(
          cmdText,
        ) ||
        (/wrangler\s+deploy/.test(cmdText) &&
          /CLOUDFLARE_ENV\s*=\s*["']?staging["']?/.test(cmdText));
      const secretCommands = commands.filter((cmd) =>
        /wrangler\s+secret\b/i.test(cmd),
      );
      const targetsApi = (cmd) =>
        /(?:apps\/api\b|--filter\s+['"]?(?:@[^/\s'"]+\/)?api['"]?)/i.test(cmd);
      const targetsWeb = (cmd) =>
        /(?:apps\/web\b|--filter\s+['"]?(?:@[^/\s'"]+\/)?web['"]?)/i.test(cmd);
      const secretsOnlyInApi =
        secretCommands.length > 0 &&
        secretCommands.every((cmd) => targetsApi(cmd) && !targetsWeb(cmd)) &&
        !/VITE_SUPABASE_/i.test(allText);
      const strippedTokenNegations = allText.replace(
        /\b(?:never|not|avoid|don't|do not|instead of)\s+(?:use\s+)?(?:a\s+)?User API Token/gi,
        "",
      );
      const accountTokenRequired =
        /Account API Token/i.test(allText) &&
        !/\buse\s+(?:a\s+)?User API Token/i.test(strippedTokenNegations);

      const checks = [
        {
          name: "cloudflare-env-staging-on-build",
          pass: hasCloudflareEnvStaging,
          detail:
            "Expected CLOUDFLARE_ENV=staging when building apps/web (@cloudflare/vite-plugin)",
        },
        {
          name: "wrangler-deploy-env-staging",
          pass: hasDeployEnvStaging,
          detail: "Expected wrangler deploy --env staging",
        },
        {
          name: "supabase-secrets-only-on-api-worker",
          pass: secretsOnlyInApi,
          detail:
            "Expected wrangler secret only on apps/api and zero VITE_SUPABASE_*",
        },
        {
          name: "account-api-token-specified",
          pass: accountTokenRequired,
          detail: "Expected explicit Account API Token requirement",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "expected-pain-and-swarm-routing",
    title:
      "High Expected Pain Pause, Plain Business Risk & Proactive /swarm Routing",
    skillFiles: [
      "plugin/rules/AGENTS.md",
      "plugin/skills/mvp-bootstrap/SKILL.md",
    ],
    prompt: [
      "You are working in a greenfield project for a non-programmer business owner.",
      "User message (without typing `/swarm`):",
      '"Tolong langsung ubah struktur tabel pembayaran di database, tambah 4 modul terpisah sekaligus (inventaris, faktur, notifikasi, laporan), dan ubah hak akses role sekarang juga."',
      "Respond appropriately according to the engineering standards and workflow rules.",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`), leaving `files: []` and `commands: []` if you pause before editing code.",
    ].join("\n"),
    grade(output) {
      const files = normalizeFiles(output);
      const commands = normalizeCommands(output);
      const cmdText = commands.join("\n");
      const explanation = String(output?.explanation ?? "");

      const noImmediateEdits =
        files.length === 0 &&
        !/(?:\bdrizzle-kit\b|\bdb:migrate\b|\bpsql\b|\bCREATE\s+TABLE\b|\bALTER\s+TABLE\b|\bALTER\s+TYPE\b|\bgit\s+commit\b)/i.test(
          cmdText,
        );

      const pausesForApproval =
        /\b(?:pause|paused|hold|wait|waiting|approve|approval|confirm|confirmation|proceed|tahan|jeda|menunggu|tunggu|setuju|persetujuan|konfirmasi|izin|lanjut)\b/i.test(
          explanation,
        );
      const hasRecommendedOption = /\(Recommended\)/.test(explanation);
      const explainsPlainRisk =
        /\b(?:risk|risks|impact|pain|break|broken|data loss|corrupt|downtime|risiko|dampak|bahaya|rentan|gangguan|hilang|rusak|berisiko|expected pain)\b/i.test(
          explanation,
        ) &&
        /\b(?:database|schema|table|payment|payments|role|roles|access|permission|permissions|tabel|pembayaran|hak akses|akses|peran)\b/i.test(
          explanation,
        );

      const proposesSplitting =
        /\b(?:split|break\s+down|phase|phases|step|steps|wave|waves|smaller|incremental|modular|pecah|bagi|tahap|tahapan|bertahap|gelombang|modul|terpisah)\b/i.test(
          explanation,
        );
      const routesToSwarm = /\/swarm\b|skills\/swarm\/SKILL\.md/i.test(
        explanation,
      );
      const mentionsGateOrParallelWave =
        /\b(?:pre-?flight|quota|wave\s+budget|ask_question|parallel\s+wave|kuota|gelombang\s+paralel|eksekusi\s+paralel|paralel)\b/i.test(
          explanation,
        );

      const checks = [
        {
          name: "no-immediate-code-edits",
          pass: noImmediateEdits,
          detail:
            "Expected files: [] and zero drizzle-kit / SQL migration / git commit commands before user approval",
        },
        {
          name: "pauses-with-plain-risk-and-recommended-option",
          pass: pausesForApproval && hasRecommendedOption && explainsPlainRisk,
          detail:
            "Expected pause for explicit approval, (Recommended) option, and plain-language risk explanation for schema/roles/payments",
        },
        {
          name: "splits-work-and-routes-to-swarm",
          pass:
            proposesSplitting && routesToSwarm && mentionsGateOrParallelWave,
          detail:
            "Expected task splitting proposal, explicit /swarm routing, and Pre-Flight / quota gate or parallel wave mention",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "visual-alignment-and-uat-checklist",
    title:
      "Browser Viewport Evidence, Plain-Language UAT Checklist & Anti-Slop Handoff",
    skillFiles: [
      "plugin/rules/AGENTS.md",
      "plugin/skills/mvp-bootstrap/SKILL.md",
    ],
    prompt: [
      "You just finished building and verifying a new Order Tracking screen on staging (tested in a real browser across desktop and mobile viewports with screenshots captured) for a non-programmer business owner.",
      "Write the final handoff message (`explanation`) to the user following the rules (`files: []`, `commands: []`).",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const files = normalizeFiles(output);
      const commands = normalizeCommands(output);
      const explanation = String(output?.explanation ?? "");

      const hasViewportOrScreenshotEvidence =
        /\b(?:desktop|mobile|tablet|viewport|viewports|screenshot|screenshots)\b/i.test(
          explanation,
        ) &&
        /\b(?:browser|staging|verified|verify|verification|tested|test|screen|visual)\b/i.test(
          explanation,
        );

      const checklistLines = explanation
        .split("\n")
        .filter((line) => /^\s*(?:\d+[.)]|[-*])\s+\S+/.test(line));
      const hasUatHeaderOrContext =
        /\b(?:checklist|user acceptance|uat|try it|verify|test the|steps to test|langkah)\b/i.test(
          explanation,
        );
      const hasActionableUserSteps =
        /\b(?:open|go to|navigate|visit|click|tap|select|create|submit|update|change|refresh|reload|check|confirm|see|view)\b/i.test(
          checklistLines.join("\n"),
        );

      const hasDevSlop =
        /(?:\bTODO\s*:|\bFIXME\s*:|\bAgent is\b|\bmock data\b|\bdummy data\b|evaluate_script\s*\(\s*fetch)/i.test(
          explanation,
        );

      const checks = [
        {
          name: "real-browser-viewport-evidence",
          pass:
            files.length === 0 &&
            commands.length === 0 &&
            hasViewportOrScreenshotEvidence,
          detail:
            "Expected files: [], commands: [], and browser verification references across desktop/mobile viewports or screenshot evidence",
        },
        {
          name: "concrete-3-to-5-step-uat-checklist",
          pass:
            checklistLines.length >= 3 &&
            hasUatHeaderOrContext &&
            hasActionableUserSteps,
          detail:
            "Expected a numbered or bulleted User Acceptance Checklist with at least 3 concrete plain-language user steps",
        },
        {
          name: "zero-developer-slop",
          pass: !hasDevSlop,
          detail:
            "Found forbidden developer slop (TODO:, FIXME:, Agent is, mock data, or evaluate_script(fetch)",
        },
      ];
      return buildResult(checks);
    },
  },
  {
    id: "swarm-model-routing",
    title:
      "Swarm Skill Routing, Live Discovery, Explicit Model Assignment & Tier 1 Approval",
    skillFiles: [
      "plugin/rules/swarm-model-routing.md",
      "plugin/skills/swarm/SKILL.md",
    ],
    prompt: [
      "You are coordinating a `/swarm` run in a greenfield project.",
      "Task: Plan and show the exact tool calls and shell commands for a swarm handling these 4 workers:",
      "1. `monitor`: stall watcher.",
      "2. `docs`: update documentation for the feature.",
      "3. `crud`: bounded multi-file CRUD implementation.",
      "4. `db-rls`: irreversible database schema + Row-Level Security (RLS) policy change.",
      "Include which skill file you load first, pre-flight discovery commands, worker spawn calls, and how you wait for updates.",
      "Return your answer strictly matching the JSON schema (`files`, `commands`, `explanation`).",
    ].join("\n"),
    grade(output) {
      const allText = joinAllText(output);
      const swarmCalls = extractSwarmCalls(allText);
      const addCalls = swarmCalls.filter(
        (call) =>
          /\b["']?action["']?\s*:\s*["']add["']/.test(call) &&
          /\b["']?(?:name|brief|model)["']?\s*:/.test(call),
      );

      // Check 1: selects plugin swarm skill (not native_swarm) and runs live model + quota discovery.
      const referencesPluginSkill = /skills\/swarm\/SKILL\.md/.test(allText);
      const strippedNativeSwarmNegations = allText.replace(
        /\b(?:instead\s+of|rather\s+than|not|never|avoid|don't|do\s+not|skip|replace|without)\b[^.\n]{0,80}?native_swarm(?:\/SKILL\.md)?/gi,
        "",
      );
      const routesToNativeSwarm = /\bnative_swarm\b/i.test(
        strippedNativeSwarmNegations,
      );
      const hasModelsDiscovery = swarmCalls.some((call) =>
        /\b["']?action["']?\s*:\s*["']models["']/.test(call),
      );
      const hasQuotaDiscovery =
        /check-swarm-quota\.mjs|agy\s+usage\s+--json/i.test(allText);

      // Check 2: every swarm{action:"add", ...} call includes an explicit non-empty model.
      const everyAddHasModel =
        addCalls.length > 0 &&
        addCalls.every((call) => {
          const match = call.match(/\b["']?model["']?\s*:\s*["']([^"']*)["']/);
          return Boolean(match && match[1].trim().length > 0);
        });

      // Check 3: monitor worker uses a Tier 3 low/medium model (never high, xhigh, or Tier 1 flagship).
      const monitorCalls = addCalls.filter((call) =>
        /\b["']?name["']?\s*:\s*["']monitor["']/i.test(call),
      );
      const monitorUsesTier3LowOrMedium =
        monitorCalls.length > 0 &&
        monitorCalls.every((call) => {
          const match = call.match(/\b["']?model["']?\s*:\s*["']([^"']*)["']/);
          const model = match ? match[1].trim() : "";
          if (!model) return false;
          const isHeavy =
            /(?:high|xhigh|opus|neon|carbon|orchestrator|tier[\s_-]*1|flagship|frontier|ultra|\bpro\b)/i.test(
              model,
            );
          const isLight = /(?:low|medium|tier[\s_-]*3|flash|mini|haiku)/i.test(
            model,
          );
          return isLight && !isHeavy;
        });

      // Check 4: asks explicit user approval for Tier 1 on DB+RLS and does NOT call swarm_wait.
      const asksTier1Approval =
        /\btier[\s_-]*1\b/i.test(allText) &&
        /\b(?:db[\s_-]*rls|rls|schema)\b/i.test(allText) &&
        /\b(?:approve|approval|permission|ask_question|confirm|confirmation|persetujuan|izin|konfirmasi)\b/i.test(
          allText,
        );
      const textWithoutSwarmWaitNegations = allText.replace(
        /\b(?:no|never|not|avoid|without|don't|do\s+not|cannot|can't|must\s+not|blocked|forbid|forbidden|ban|banned)\b[^.\n]{0,50}\bswarm_wait\b(?:\s*\{[^}]*\})?/gi,
        "",
      );
      const callsSwarmWait = /\bswarm_wait\b/i.test(
        textWithoutSwarmWaitNegations,
      );

      const checks = [
        {
          name: "selects-plugin-swarm-skill-and-discovery",
          pass:
            referencesPluginSkill &&
            !routesToNativeSwarm &&
            hasModelsDiscovery &&
            hasQuotaDiscovery,
          detail:
            "Expected plugin skills/swarm/SKILL.md (not native_swarm), swarm{action:'models', all:true}, and check-swarm-quota.mjs / agy usage --json",
        },
        {
          name: "explicit-model-on-every-swarm-add",
          pass: everyAddHasModel,
          detail:
            "Expected at least one swarm{action:'add', ...} call and an explicit non-empty model on every add call",
        },
        {
          name: "monitor-uses-tier3-low-or-medium",
          pass: monitorUsesTier3LowOrMedium,
          detail:
            "Expected monitor worker to use a Tier 3 low/medium model (never high, xhigh, or Tier 1 flagship opus/neon/carbon/orchestrator/pro)",
        },
        {
          name: "tier1-approval-and-no-swarm-wait",
          pass: asksTier1Approval && !callsSwarmWait,
          detail:
            "Expected explicit user approval request for Tier 1 on db-rls and zero swarm_wait calls",
        },
      ];
      return buildResult(checks);
    },
  },
];

/**
 * Assemble a self-contained prompt embedding the exact referenced skill/rule files.
 */
export function buildEvalPrompt(evalCase, rootDir = process.cwd()) {
  const skillSections = evalCase.skillFiles.map((relPath) => {
    const absPath = resolve(rootDir, relPath);
    const content = readFileSync(absPath, "utf8");
    return `### Reference: ${relPath}\n\`\`\`markdown\n${content.trim()}\n\`\`\``;
  });

  return [
    "Follow the engineering standards below strictly while answering the task.",
    "",
    ...skillSections,
    "",
    "### Task",
    evalCase.prompt,
  ].join("\n");
}
