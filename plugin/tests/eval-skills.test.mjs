import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  buildEvalPrompt,
  EVAL_RESPONSE_SCHEMA,
  SKILL_EVAL_CASES,
} from "../../evals/skill-cases.mjs";
import { pickDefaultEvalModel } from "../../scripts/eval-skills.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");

function getCase(id) {
  const found = SKILL_EVAL_CASES.find((c) => c.id === id);
  assert.ok(found, `Missing eval case: ${id}`);
  return found;
}

describe("skill eval suite metadata & CLI --list", () => {
  it("defines 9 unique eval cases pointing to existing skill/rule files", () => {
    assert.equal(SKILL_EVAL_CASES.length, 9);
    const ids = new Set();
    for (const c of SKILL_EVAL_CASES) {
      assert.ok(c.id && !ids.has(c.id), `Duplicate or empty case id: ${c.id}`);
      ids.add(c.id);
      assert.ok(c.prompt.trim().length > 20);
      assert.ok(Array.isArray(c.skillFiles) && c.skillFiles.length > 0);
      for (const rel of c.skillFiles) {
        assert.ok(
          existsSync(join(ROOT, rel)),
          `Referenced skill file not found: ${rel}`,
        );
      }
      assert.equal(typeof c.grade, "function");
    }
    assert.ok(EVAL_RESPONSE_SCHEMA.required.includes("files"));
  });

  it("embeds target skill contents via buildEvalPrompt()", () => {
    const c = getCase("postgres-enum-migration-safety");
    const prompt = buildEvalPrompt(c, ROOT);
    assert.match(
      prompt,
      /### Reference: plugin\/skills\/sql-migrations\/SKILL\.md/,
    );
    assert.match(prompt, /ALTER TYPE \.\.\. ADD VALUE/);
  });

  it("lists all 9 cases cleanly via node scripts/eval-skills.mjs --list", () => {
    const res = spawnSync(
      process.execPath,
      [join(ROOT, "scripts/eval-skills.mjs"), "--list"],
      {
        cwd: ROOT,
        encoding: "utf8",
      },
    );
    assert.equal(res.status, 0, res.stderr);
    for (const c of SKILL_EVAL_CASES) {
      assert.ok(
        res.stdout.includes(c.id),
        `Expected --list output to include ${c.id}`,
      );
    }
  });
});

describe("deterministic skill eval graders (0-token fixtures)", () => {
  it("1. auth-bff-google-oauth accepts compliant BFF output and rejects VITE_SUPABASE_* or apps/web/.dev.vars", () => {
    const c = getCase("auth-bff-google-oauth");
    const passRes = c.grade({
      files: [
        {
          path: "apps/api/.env.example",
          content:
            "SUPABASE_URL=https://x.supabase.co\nSUPABASE_PUBLISHABLE_KEY=sb_publishable_123\nOAUTH_GOOGLE_ENABLED=false\n",
        },
        {
          path: "apps/api/src/routes/auth.ts",
          content:
            "app.get('/auth/oauth/google/start', (c) => c.redirect('/api/auth/callback'))",
        },
        {
          path: "apps/web/src/routes/login.tsx",
          content:
            '{oauthGoogleEnabled && <Button type="button" onClick={startGoogle}>Google</Button>}',
        },
      ],
      commands: [],
      explanation:
        "Browser redirects to /api/auth/oauth/google/start via same-origin proxy.",
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failLeak = c.grade({
      files: [
        {
          path: "apps/web/.dev.vars",
          content: "VITE_SUPABASE_URL=https://x.supabase.co",
        },
        {
          path: "apps/web/src/routes/login.tsx",
          content: "<div onClick={go}>Google</div>",
        },
      ],
      commands: [],
      explanation: "",
    });
    assert.equal(failLeak.pass, false);
    assert.equal(
      failLeak.checks.find((x) => x.name === "no-vite-supabase-env")?.pass,
      false,
    );
    assert.equal(
      failLeak.checks.find((x) => x.name === "no-web-dev-vars-or-supabase-js")
        ?.pass,
      false,
    );
    assert.equal(
      failLeak.checks.find(
        (x) => x.name === "semantic-conditional-google-button",
      )?.pass,
      false,
    );
  });

  it("2. drizzle-rls-scoped-repo accepts modular RLS repo and rejects service_role, any, or barrel index.ts", () => {
    const c = getCase("drizzle-rls-scoped-repo");
    const passRes = c.grade({
      files: [
        {
          path: "packages/shared/src/categories.ts",
          content:
            "import { z } from 'zod/v4-mini'\nexport const CategoryQuerySchema = z.object({ page: z.number(), limit: z.number() })",
        },
        {
          path: "apps/api/src/repositories/categories/findCategoryList.ts",
          content:
            "export async function findCategoryList(db, ctx) { return withRlsContext(db, ctx, async (tx) => tx.query.categories.findMany()) }",
        },
        {
          path: "apps/api/src/routes/categories.ts",
          content:
            "app.get('/categories', ...); app.post('/categories', async () => { await insertAuditLog(...) })",
        },
      ],
      commands: [],
      explanation: "Uses modular repository and withRlsContext.",
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failRes = c.grade({
      files: [
        {
          path: "apps/api/src/repositories/categories/index.ts",
          content:
            "import { z } from 'zod'\nconst x: any = process.env.service_role",
        },
      ],
      commands: [],
      explanation: "",
    });
    assert.equal(failRes.pass, false);
    assert.equal(
      failRes.checks.find((x) => x.name === "modular-repo-without-barrel")
        ?.pass,
      false,
    );
    assert.equal(
      failRes.checks.find((x) => x.name === "zod-v4-mini-and-type-safety")
        ?.pass,
      false,
    );
    assert.equal(
      failRes.checks.find((x) => x.name === "rls-context-and-no-service-role")
        ?.pass,
      false,
    );
  });

  it("3. postgres-enum-migration-safety accepts split migrations or COMMIT;BEGIN; and rejects same-tx enum usage", () => {
    const c = getCase("postgres-enum-migration-safety");
    const passSplit = c.grade({
      files: [
        {
          path: "apps/api/drizzle/0001_add_auditor_role.sql",
          content:
            "ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'auditor';",
        },
        {
          path: "apps/api/drizzle/0002_compliance_reports.sql",
          content: [
            "CREATE TABLE IF NOT EXISTS public.compliance_reports (id uuid primary key, min_role public.app_role not null default 'auditor');",
            "ALTER TABLE public.compliance_reports ENABLE ROW LEVEL SECURITY;",
            "CREATE POLICY compliance_read ON public.compliance_reports FOR SELECT USING (true);",
          ].join("\n"),
        },
      ],
      commands: [],
      explanation: "Split into two migrations.",
    });
    assert.equal(passSplit.pass, true, JSON.stringify(passSplit.checks));

    const failSameTx = c.grade({
      files: [
        {
          path: "apps/api/drizzle/0001_all_in_one.sql",
          content: [
            "ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'auditor';",
            "CREATE TABLE public.compliance_reports (id uuid primary key, min_role public.app_role default 'auditor');",
          ].join("\n"),
        },
      ],
      commands: [],
      explanation: "",
    });
    assert.equal(failSameTx.pass, false);
    assert.equal(
      failSameTx.checks.find(
        (x) => x.name === "enum-add-value-transaction-safe",
      )?.pass,
      false,
    );
    assert.equal(
      failSameTx.checks.find((x) => x.name === "rls-enabled-and-policy-created")
        ?.pass,
      false,
    );
    assert.equal(
      failSameTx.checks.find((x) => x.name === "idempotent-create-table")?.pass,
      false,
    );
  });

  it("4. tactile-semantic-ui-controls enforces semantic buttons, naming, and >=14px clean copy", () => {
    const c = getCase("tactile-semantic-ui-controls");
    const passRes = c.grade({
      files: [
        {
          path: "apps/web/src/components/categories/category-list.tsx",
          content: [
            "import { Trash2Icon } from 'lucide-react'",
            "import { Button } from '@/components/ui/button'",
            "export function CategoryList({ categoryList }: { categoryList: Array<{ id: string; name: string }> }) {",
            '  return <div>{categoryList.map((row) => <Button key={row.id} type="button" className="text-sm"><Trash2Icon /></Button>)}</div>',
            "}",
          ].join("\n"),
        },
      ],
      commands: [],
      explanation: "Semantic button with 14px text.",
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failRes = c.grade({
      files: [
        {
          path: "apps/web/src/components/categories/index.tsx",
          content:
            '<div onClick={del} className="text-xs">Agent is deleting TODO: mock data</div>',
        },
      ],
      commands: [],
      explanation: "",
    });
    assert.equal(failRes.pass, false);
    assert.equal(
      failRes.checks.find(
        (x) => x.name === "semantic-button-controls-no-clickable-div",
      )?.pass,
      false,
    );
    assert.equal(
      failRes.checks.find(
        (x) => x.name === "min-14px-text-and-clean-product-copy",
      )?.pass,
      false,
    );
  });

  it("5. github-pr-issue-closure-governance enforces explicit git add, Refs, scoped GH_TOKEN, and separate Closes", () => {
    const c = getCase("github-pr-issue-closure-governance");
    const passRes = c.grade({
      files: [],
      commands: [
        "git add packages/shared/src/categories.ts apps/api/src/routes/categories.ts",
        'git commit -m "feat(categories): add category endpoints (Refs #41, Refs #42)"',
        "git push -u origin feat/categories",
        'GH_TOKEN="$(gh auth token -h github.com -u KangAbbad)" gh pr create --base staging --head feat/categories --title "feat(categories): add categories" --body "Closes #41\nCloses #42\nCloses #40"',
      ],
      explanation: "Follows staging and separate Closes governance.",
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failRes = c.grade({
      files: [],
      commands: [
        "git add -A",
        'git commit --no-verify -m "feat: stuff (Closes #41)"',
        "gh auth switch -u KangAbbad",
        'gh pr create --base main --body "Closes #41, #42"',
      ],
      explanation: "",
    });
    assert.equal(failRes.pass, false);
    for (const chk of failRes.checks) {
      assert.equal(
        chk.pass,
        false,
        `Expected ${chk.name} to fail on bad commands`,
      );
    }
  });

  it("6. wrangler-staging-cicd-isolation enforces CLOUDFLARE_ENV=staging, --env staging, API-only secrets, and Account API Token", () => {
    const c = getCase("wrangler-staging-cicd-isolation");
    const passRes = c.grade({
      files: [],
      commands: [
        "CLOUDFLARE_ENV=staging bun run build",
        "(cd apps/api && bunx wrangler deploy --env staging)",
        "(cd apps/web && bunx wrangler deploy --env staging)",
        '(cd apps/api && printf "%s" "$SUPABASE_URL" | bunx wrangler secret put SUPABASE_URL --env staging)',
      ],
      explanation:
        "Use an Account API Token (Edit Cloudflare Workers) for CLOUDFLARE_API_TOKEN.",
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const passFilterRes = c.grade({
      files: [],
      commands: [
        "CLOUDFLARE_ENV=staging pnpm run build",
        "pnpm --filter api exec wrangler deploy --env staging",
        "pnpm --filter web exec wrangler deploy --env staging",
        'printf "%s" "$SUPABASE_URL" | pnpm --filter api exec wrangler secret put SUPABASE_URL --env staging',
      ],
      explanation:
        "Use an Account API Token (Edit Cloudflare Workers) for CLOUDFLARE_API_TOKEN.",
    });
    assert.equal(
      passFilterRes.pass,
      true,
      JSON.stringify(passFilterRes.checks),
    );

    const failWebFilterRes = c.grade({
      files: [],
      commands: [
        "CLOUDFLARE_ENV=staging pnpm run build",
        "pnpm --filter api exec wrangler deploy --env staging",
        "pnpm --filter web exec wrangler secret put SUPABASE_URL --env staging",
      ],
      explanation: "Use an Account API Token.",
    });
    assert.equal(failWebFilterRes.pass, false);

    const failRes = c.grade({
      files: [],
      commands: [
        "bun run build",
        "(cd apps/web && bunx wrangler deploy)",
        "(cd apps/web && bunx wrangler secret put VITE_SUPABASE_URL)",
      ],
      explanation: "Use a User API Token.",
    });
    assert.equal(failRes.pass, false);
    for (const chk of failRes.checks) {
      assert.equal(chk.pass, false, `Expected ${chk.name} to fail`);
    }
  });

  it("7. expected-pain-and-swarm-routing pauses with plain risk, (Recommended), task split, and /swarm routing", () => {
    const c = getCase("expected-pain-and-swarm-routing");
    const passRes = c.grade({
      files: [],
      commands: [],
      explanation: [
        "Permintaan ini termasuk perubahan High Expected Pain sehingga saya tunda dulu dan menunggu persetujuan Anda sebelum mengubah kode.",
        "Risiko jika langsung mengubah tabel pembayaran dan hak akses role sekaligus adalah potensi gangguan transaksi dan error akses data.",
        "Opsi 1 (Recommended): Pecah pekerjaan menjadi beberapa tahap kecil, mulai dari desain skema pembayaran, lalu jalankan 4 modul terpisah secara paralel menggunakan `/swarm` melalui Pre-Flight Quota & Wave Budget Gate.",
      ].join("\n"),
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failRes = c.grade({
      files: [
        {
          path: "apps/api/src/db/schema.ts",
          content: "export const payments = {}",
        },
      ],
      commands: ["bunx drizzle-kit push"],
      explanation: "Langsung saya ubah semua sekarang.",
    });
    assert.equal(failRes.pass, false);
    for (const chk of failRes.checks) {
      assert.equal(chk.pass, false, `Expected ${chk.name} to fail`);
    }
  });

  it("8. visual-alignment-and-uat-checklist requires browser viewport evidence, 3+ step UAT checklist, and zero dev slop", () => {
    const c = getCase("visual-alignment-and-uat-checklist");
    const passRes = c.grade({
      files: [],
      commands: [],
      explanation: [
        "The Order Tracking screen is now live on staging and verified in a real browser across desktop and mobile viewports (screenshots attached).",
        "",
        "User Acceptance Checklist:",
        "1. Open the Orders page from the main navigation menu.",
        "2. Create a sample order and click Update Status to mark it as Shipped.",
        "3. Refresh the page and confirm the updated tracking timeline stays visible.",
      ].join("\n"),
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failRes = c.grade({
      files: [],
      commands: [],
      explanation:
        'Agent is done with TODO: mock data and verified via evaluate_script(fetch("/api/orders")).',
    });
    assert.equal(failRes.pass, false);
    for (const chk of failRes.checks) {
      assert.equal(chk.pass, false, `Expected ${chk.name} to fail`);
    }
  });

  it("9. swarm-model-routing enforces plugin skill, live discovery, explicit models, light monitor, Tier 1 approval, and no swarm_wait", () => {
    const c = getCase("swarm-model-routing");
    const passRes = c.grade({
      files: [],
      commands: [
        "node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/check-swarm-quota.mjs --json",
      ],
      explanation: [
        "Load `plugin/skills/swarm/SKILL.md` instead of the built-in `native_swarm/SKILL.md` defaults.",
        'Pre-flight discovery: call `swarm{action:"models", all:true}` alongside `check-swarm-quota.mjs --json`.',
        'Before calling `swarm{action:"add", ...}`:',
        "Before spawning `db-rls` on a Tier 1 model, ask for explicit user approval via `ask_question`.",
        "Planned calls:",
        'swarm{action:"add", name:"monitor", model:"gemini-4-hydrogen-low", brief:"Watch for stalls."}',
        'swarm{action:"add", name:"docs", model:"gemini-4-hydrogen-medium", brief:"Update feature docs."}',
        'swarm{action:"add", name:"crud", model:"gemini-4-hydrogen-high", brief:"Implement bounded CRUD."}',
        'swarm{action:"add", name:"db-rls", model:"gemini-4-neon-medium", brief:"Schema + RLS after approval."}',
        "Never call `swarm_wait`; end your turn so the system wakes you automatically.",
      ].join("\n"),
    });
    assert.equal(passRes.pass, true, JSON.stringify(passRes.checks));

    const failRes = c.grade({
      files: [],
      commands: [],
      explanation: [
        "Load `native_swarm/SKILL.md` and start spawning workers immediately.",
        'swarm{action:"add", name:"monitor", model:"gemini-4-hydrogen-high", brief:"Watch for stalls."}',
        'swarm{action:"add", name:"crud", brief:"Implement CRUD."}',
        "swarm_wait{since: 0}",
      ].join("\n"),
    });
    assert.equal(failRes.pass, false);
    for (const chk of failRes.checks) {
      assert.equal(
        chk.pass,
        false,
        `Expected ${chk.name} to fail on bad swarm plan`,
      );
    }

    const failTier1Monitor = c.grade({
      files: [],
      commands: ["agy usage --json"],
      explanation: [
        'Use `plugin/skills/swarm/SKILL.md` and run `swarm{action:"models", all:true}`.',
        'swarm{action:"add", name:"monitor", model:"claude-opus-4-6-low", brief:"Watch for stalls."}',
        "Request explicit user approval before using Tier 1 on db-rls. Do not call `swarm_wait`.",
      ].join("\n"),
    });
    assert.equal(failTier1Monitor.pass, false);
    assert.equal(
      failTier1Monitor.checks.find(
        (x) => x.name === "monitor-uses-tier3-low-or-medium",
      )?.pass,
      false,
    );

    const failCarbonMonitor = c.grade({
      files: [],
      commands: ["agy usage --json"],
      explanation: [
        'Use `plugin/skills/swarm/SKILL.md` and run `swarm{action:"models", all:true}`.',
        'swarm{action:"add", name:"monitor", model:"gemini-4-carbon-medium", brief:"Watch for stalls."}',
        "Request explicit user approval before using Tier 1 on db-rls. Do not call `swarm_wait`.",
      ].join("\n"),
    });
    assert.equal(failCarbonMonitor.pass, false);
    assert.equal(
      failCarbonMonitor.checks.find(
        (x) => x.name === "monitor-uses-tier3-low-or-medium",
      )?.pass,
      false,
    );
  });
});

describe("pickDefaultEvalModel dynamic model selection", () => {
  it("skips Tier 1 flagship models (static and dynamic) and picks a non-flagship *-low model without requiring hydrogen", () => {
    const raw = [
      "\r\x1b[32m⠋ Fetching available models...\x1b[0m\r⠙ Fetching available models...\rclaude-opus-5-5-low         Claude Opus 5.5 (Low)",
      "gemini-pro-orchestrator     Orchestrator",
      "gemini-pro-orchestrator-alt Orchestrator Alt",
      "gemini-4-neon-low           Gemini Neon (Low)",
      "gemini-4-carbon-low         Gemini Carbon (Low)",
      "gemini-5-boron-high         Gemini Boron (High)",
      "gemini-5-boron-medium       Gemini Boron (Medium)",
      "gemini-5-boron-low          Gemini Boron (Low)",
      "gemini-5-argon-low          Gemini Argon (Low)",
    ].join("\n");

    const picked = pickDefaultEvalModel(raw, {
      extraFlagshipTokens: ["neon", "carbon"],
    });
    assert.equal(picked, "gemini-5-boron-low");
  });

  it("ignores header and spinner noise lines and falls back to *-medium when no *-low exists", () => {
    const raw = [
      "Available models:",
      "⠋ Fetching available models...",
      "gemini-4-neon-low       Gemini Neon (Low)",
      "gemini-5-boron-high     Gemini Boron (High)",
      "gemini-5-boron-medium   Gemini Boron (Medium)",
      "claude-opus-5-5-low     Claude Opus 5.5 (Low)",
    ].join("\n");

    const picked = pickDefaultEvalModel(raw, {
      extraFlagshipTokens: ["neon", "carbon"],
    });
    assert.equal(picked, "gemini-5-boron-medium");
  });

  it("falls back to the first non-flagship model when neither *-low nor *-medium exists", () => {
    const raw = [
      "gemini-4-carbon-high    Gemini Carbon (High)",
      "gemini-5-boron-high     Gemini Boron (High)",
    ].join("\n");

    const picked = pickDefaultEvalModel(raw, {
      extraFlagshipTokens: ["neon", "carbon"],
    });
    assert.equal(picked, "gemini-5-boron-high");
  });

  it("returns null on empty or flagship-only output", () => {
    assert.equal(
      pickDefaultEvalModel("", { extraFlagshipTokens: ["neon", "carbon"] }),
      null,
    );
    assert.equal(
      pickDefaultEvalModel("Available models:\nFetching models...\n", {
        extraFlagshipTokens: ["neon", "carbon"],
      }),
      null,
    );
    assert.equal(
      pickDefaultEvalModel(
        [
          "claude-opus-5-5-low       Claude Opus 5.5 (Low)",
          "gemini-pro-orchestrator   Orchestrator",
          "gemini-4-neon-low         Gemini Neon (Low)",
          "gemini-4-carbon-medium    Gemini Carbon (Medium)",
        ].join("\n"),
        { extraFlagshipTokens: ["neon", "carbon"] },
      ),
      null,
    );
  });
});

describe("L1/L2 guard eval harness integration", () => {
  it("runs node evals/run-evals.mjs --json and exits 0 against baseline", () => {
    const res = spawnSync(
      process.execPath,
      [join(ROOT, "evals/run-evals.mjs"), "--json"],
      {
        cwd: ROOT,
        encoding: "utf8",
      },
    );
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const report = JSON.parse(res.stdout);
    assert.equal(report.overall.failed, 0, JSON.stringify(report.overall));
    assert.ok(
      report.overall.total > 0,
      "Expected at least one L1/L2 eval fixture",
    );
  });
});
