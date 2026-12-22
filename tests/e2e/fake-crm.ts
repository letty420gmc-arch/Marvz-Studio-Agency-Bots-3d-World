import type { Page, WebSocketRoute } from "@playwright/test";
import demo from "../../src/demo.json" with { type: "json" };

/**
 * A fake Squad CRM for live-mode tests: answers Supabase auth, REST and realtime the
 * way the real project does for an account, and records every request so tests can
 * check what the world asked for.
 */
export const CRM = "https://crm-e2e.supabase.co";
export const CRM_APP = "https://crm.example.test";

type Row = Record<string, unknown>;
const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60000).toISOString();

const GIG_AGENTS = [
  { code: "gig_lead", name: "Gig Lead", kind: "ai", title: "Gigs coordinator", description: null, color: "#e879f9", active: true, team: "gigs" },
  { code: "gig_scout", name: "Scout", kind: "ai", title: "Gig finder", description: null, color: "#22d3ee", active: true, team: "gigs" },
  { code: "gig_qualifier", name: "Qualifier", kind: "ai", title: "Gig qualifier", description: null, color: "#a3e635", active: true, team: "gigs" },
  { code: "gig_bidder", name: "Bidder", kind: "ai", title: "Proposals", description: null, color: "#fbbf24", active: true, team: "gigs" },
];
const AGENCY_AGENTS = (demo.agents as Row[]).map((a) => ({ ...a, team: ["letty", "marvin"].includes(a.code as string) ? "owners" : "agency" }));

export type Account = "owner" | "agency" | "gigs";
/** What RLS lets each kind of account read from agents (migration 23: each team sees itself and the owners). */
function agentsFor(acct: Account) {
  const all = [...AGENCY_AGENTS, ...GIG_AGENTS];
  if (acct === "owner") return all;
  return all.filter((a) => a.team === "owners" || a.team === (acct === "agency" ? "agency" : "gigs"));
}

export const LIVE = {
  activity: [
    { id: 9001, agent_code: "hunter", action: "create_lead", entity_type: "lead", summary: "LIVE-E2E Created lead SQ-901 Panadería Test", created_at: iso(3), payload: {}, team: "agency" },
    { id: 9002, agent_code: "jordan", action: "submit_draft_batch", entity_type: "batch", summary: "LIVE-E2E Batch #7 sent to Marvin", created_at: iso(40), payload: {}, team: "agency" },
    { id: 9101, agent_code: "gig_scout", action: "create_gig", entity_type: "gig", summary: "LIVE-E2E GIG-31 found on upwork: Webflow site", created_at: iso(2), payload: {}, team: "gigs" },
  ],
  escalations: [
    { id: "e1", ref: 41, raised_by: "dana", title: "LIVE-E2E client late with content", severity: "high", status: "with_marvin", assigned_to: "marvin", created_at: iso(90) },
    { id: "e2", ref: 42, raised_by: "quinn", title: "LIVE-E2E discount request", severity: "low", status: "open", assigned_to: "top_g", created_at: iso(200) },
  ],
  batches: [{ id: "b7", ref: 7, status: "pending", submitted_by: "jordan", submitted_at: iso(40) }],
  leads: [
    ...["found", "found", "screened", "proposal", "signed", "care_plan"].map((stage, i) => ({ id: `l${i}`, stage, owner_agent: "hunter", stage_changed_at: iso(60), created_at: iso(60 * 24 * i), manual_check: "PASS" })),
  ],
  // pipeline = draft+quoted+proposed = 1000+2000+500; win rate = 2 signed / (2+1 lost) = 67%
  deals: [
    { id: "d1", status: "quoted", one_off_total_usd: 1000, monthly_total_usd: 0, signed_at: null, created_by: "quinn", created_at: iso(500) },
    { id: "d2", status: "proposed", one_off_total_usd: 2000, monthly_total_usd: 0, signed_at: null, created_by: "quinn", created_at: iso(500) },
    { id: "d3", status: "draft", one_off_total_usd: 500, monthly_total_usd: 0, signed_at: null, created_by: "quinn", created_at: iso(500) },
    { id: "d4", status: "signed", one_off_total_usd: 3000, monthly_total_usd: 0, signed_at: iso(100), created_by: "quinn", created_at: iso(900) },
    { id: "d5", status: "signed", one_off_total_usd: 4000, monthly_total_usd: 0, signed_at: iso(5000), created_by: "quinn", created_at: iso(9000) },
    { id: "d6", status: "lost", one_off_total_usd: 800, monthly_total_usd: 0, signed_at: null, created_by: "quinn", created_at: iso(9000) },
  ],
  // MRR billing now = 150 (the second plan is still in its included months)
  care: [
    { id: "c1", monthly_usd: 150, status: "active", renewal_date: "2099-01-01", included_until: null },
    { id: "c2", monthly_usd: 99, status: "active", renewal_date: "2099-01-01", included_until: "2099-01-01" },
  ],
  projects: [
    { id: "p1", name: "LIVE-E2E Site", status: "active", slot_month: new Date().toISOString().slice(0, 7) + "-01" },
    { id: "p2", name: "LIVE-E2E Old", status: "delivered", slot_month: "2020-01-01" },
  ],
  milestones: [{ id: "m1", project_id: "p1", title: "Design", due_date: "2020-01-02", status: "pending", projects: { name: "LIVE-E2E Site" } }],
  terms: [{ key: "capacity", value: { projects_per_month: 3 } }],
  gigs: [
    { id: "g1", ref: 31, title: "LIVE-E2E Webflow site", platform: "upwork", category: "web_design", stage: "found", fit_score: null, budget_min: 500, budget_max: 900, currency: "USD", won_amount: null, created_at: iso(2), stage_changed_at: iso(2) },
    { id: "g2", ref: 32, title: "LIVE-E2E Voice agent", platform: "fiverr", category: "ai_services", stage: "proposal_ready", fit_score: 90, budget_min: 2000, budget_max: 3000, currency: "USD", won_amount: null, created_at: iso(300), stage_changed_at: iso(30) },
    { id: "g3", ref: 33, title: "LIVE-E2E Zapier flows", platform: "upwork", category: "ai_automation", stage: "won", fit_score: 80, budget_min: 800, budget_max: 1200, currency: "USD", won_amount: 1100, created_at: iso(3000), stage_changed_at: iso(600) },
    { id: "g4", ref: 34, title: "LIVE-E2E Shopify fix", platform: "upwork", category: "web_design", stage: "lost", fit_score: 70, budget_min: 300, budget_max: 500, currency: "USD", won_amount: null, created_at: iso(3000), stage_changed_at: iso(900) },
  ],
};

function jwt(sub: string) {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "HS256", typ: "JWT" })}.${b({ sub, role: "authenticated", aud: "authenticated", exp: Math.floor(now / 1000) + 3600 })}.sig`;
}

export interface FakeCrm {
  requests: URL[];
  /** Everything the world sent to prompt an agent: ask_agent arguments and squad-ai calls. */
  asked: Row[];
  runs: Row[];
  /** Finish the latest question, as squad-ai (or the plan bridge) would. */
  answer(patch: Row): void;
  /** Push a new activity_log row over realtime, as Postgres would after an insert. */
  push(row: Row): Promise<void>;
}

export async function fakeCrm(page: Page, opts: { account?: Account; password?: string; connections?: Row[]; noAsk?: boolean; runError?: string } = {}): Promise<FakeCrm> {
  const account = opts.account ?? "owner";
  const requests: URL[] = [];
  const asked: Row[] = [], runs: Row[] = [], prompts: Row[] = [];
  const connections = opts.connections ?? [{ id: "k1", kind: "api_key", label: "My Claude key", model: "test-model", is_default: true, bridge_seen_at: null }];
  const sockets: { ws: WebSocketRoute; topic: string; id: number }[] = [];

  await page.route("https://api.github.com/**", (r) => r.fulfill({ json: [] }));
  await page.route(`${CRM}/auth/v1/**`, async (r) => {
    const url = new URL(r.request().url());
    requests.push(url);
    if (url.pathname.endsWith("/token")) {
      const body = r.request().postDataJSON() as { password?: string };
      if (opts.password && body?.password !== opts.password) {
        return r.fulfill({ status: 400, json: { error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials", code: "invalid_credentials" } });
      }
      const user = { id: "u-" + account, aud: "authenticated", role: "authenticated", email: `${account}@example.test`, app_metadata: {}, user_metadata: {}, created_at: iso(10000) };
      return r.fulfill({ json: { access_token: jwt(user.id), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(now / 1000) + 3600, refresh_token: "refresh", user } });
    }
    if (url.pathname.endsWith("/logout")) return r.fulfill({ status: 204, body: "" });
    return r.fulfill({ json: {} });
  });
  await page.route(`${CRM}/rest/v1/**`, async (r) => {
    const url = new URL(r.request().url());
    requests.push(url);
    const table = url.pathname.split("/").pop()!;
    const team = url.searchParams.get("team");
    if (opts.noAsk && ["ai_connections", "agent_prompts", "ask_agent"].includes(table)) {
      return r.fulfill({ status: 404, json: { code: "PGRST205", message: "Could not find the table in the schema cache" } });
    }
    if (table === "ask_agent") {
      const b = r.request().postDataJSON() as Row;
      asked.push(b);
      const row = { id: `q${prompts.length + 1}`, agent_code: b.p_agent, route: b.p_route, source: b.p_source, prompt: b.p_prompt, status: "queued", answer: null, error: null, model: null, created_at: new Date().toISOString() };
      prompts.push(row);
      return r.fulfill({ json: { ...row, kind: connections.find((c) => c.id === b.p_connection)?.kind ?? null } });
    }
    const agencyOk = account !== "gigs";
    const gigsOk = account !== "agency";
    const json = ((): Row[] => {
      switch (table) {
        case "agents": return url.searchParams.has("auth_user_id") ? [{ code: account === "owner" ? "letty" : account === "agency" ? "hunter" : "gig_scout" }] : agentsFor(account);
        case "ai_connections": return connections;
        case "agent_prompts": {
          const agent = url.searchParams.get("agent_code"), ids = url.searchParams.get("id");
          return prompts.filter((p) => (!agent || agent === `eq.${p.agent_code}`) && (!ids || ids.includes(p.id as string))).reverse();
        }
        case "activity_log": return LIVE.activity
          .filter((a) => (a.team === "agency" ? agencyOk : gigsOk) && (!team || team === `eq.${a.team}`))
          .slice().reverse();
        case "escalations": return agencyOk ? LIVE.escalations : [];
        case "approval_batches": return agencyOk ? LIVE.batches : [];
        case "leads": return agencyOk ? LIVE.leads : [];
        case "deals": return agencyOk ? LIVE.deals : [];
        case "care_subscriptions": return agencyOk ? LIVE.care : [];
        case "projects": return agencyOk ? LIVE.projects : [];
        case "milestones": return agencyOk ? LIVE.milestones : [];
        case "catalogue_terms": return LIVE.terms;
        case "gigs": return gigsOk ? LIVE.gigs : [];
        default: return [];
      }
    })();
    // PostgREST refuses a value that isn't in an enum (the old 'with_letty' bug)
    if (table === "escalations" && url.search.includes("with_letty")) {
      return r.fulfill({ status: 400, json: { code: "22P02", message: 'invalid input value for enum escalation_status: "with_letty"' } });
    }
    return r.fulfill({ json });
  });

  await page.route(`${CRM}/functions/v1/squad-ai`, async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    runs.push(r.request().postDataJSON() as Row);
    const headers = { "access-control-allow-origin": "*" };
    return opts.runError ? r.fulfill({ status: 400, headers, json: { error: opts.runError } }) : r.fulfill({ status: 202, headers, json: { ok: true } });
  });

  // Realtime (Phoenix protocol, JSON frames [join_ref, ref, topic, event, payload])
  await page.routeWebSocket(/crm-e2e\.supabase\.co\/realtime/, (ws) => {
    ws.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw)) as [string | null, string, string, string, { config?: { postgres_changes?: Row[] } }];
      if (event === "phx_join") {
        const changes = (payload.config?.postgres_changes ?? []).map((c, i) => ({ ...c, id: 100 + i }));
        changes.forEach((c) => sockets.push({ ws, topic, id: c.id as number }));
        ws.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: changes } }]));
      } else {
        ws.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]));
      }
    });
  });

  return {
    requests, asked, runs,
    answer(patch) { Object.assign(prompts[prompts.length - 1], patch); },
    async push(row: Row) {
      for (const s of sockets) {
        s.ws.send(JSON.stringify([null, null, s.topic, "postgres_changes", {
          ids: [s.id], data: { type: "INSERT", schema: "public", table: "activity_log", commit_timestamp: new Date().toISOString(), record: row, columns: [], errors: null },
        }]));
      }
    },
  };
}

/** Collects page errors and console errors (ignoring WebGL performance chatter). */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/GL_|WebGL|GPU stall|swiftshader/i.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  return errors;
}
