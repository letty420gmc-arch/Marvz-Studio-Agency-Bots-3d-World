import { LOCALE, chosen, t } from "./i18n";
import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import demo from "./demo.json";
import { demoGigs } from "./demo-gigs";

// ---------------------------------------------------------------------------
// Types (the slice of Squad CRM's schema the world needs)
// ---------------------------------------------------------------------------
/** The CRM's workspaces (agents.team): the agency squad, the gigs team, and the owners who see both. */
export type Team = "agency" | "gigs";

export interface Agent {
  code: string; name: string; kind: "human" | "ai"; title: string;
  description: string | null; color: string; active: boolean;
  team?: "agency" | "gigs" | "owners";
}
export interface Activity {
  id: number | string; agent_code: string | null; action: string;
  entity_type: string | null; summary: string; created_at: string;
  payload?: Record<string, unknown> | null;
}
export interface Escalation {
  id: string; ref: number; raised_by: string; title: string;
  severity: "low" | "medium" | "high" | "urgent";
  /** 'with_marvin' since the CRM made Marvin the sole approver (older CRMs said 'with_letty'). */
  status: "open" | "in_review" | "with_marvin" | "with_letty" | "resolved" | "dismissed";
  assigned_to: string; created_at: string;
}
export interface Batch { id: string; ref: number; status: string; submitted_by: string | null; submitted_at: string }
export interface Lead {
  id: string; stage: string; owner_agent: string | null; stage_changed_at: string;
  created_at?: string; manual_check?: string | null;
}
export interface Project { id: string; name: string; status: string; slot_month?: string | null }
export interface Deal {
  id: string; status: string; one_off_total_usd: number; monthly_total_usd: number;
  signed_at: string | null; created_by: string | null; created_at: string;
}
export interface Care { id: string; monthly_usd: number; status: string; renewal_date: string | null; included_until?: string | null }
export interface Milestone { id: string; project_id?: string; project: string; title: string; due_date: string | null; status: string }
export interface Gig {
  id: string; ref: number; title: string; platform: string;
  category: "web_design" | "ai_automation" | "ai_services" | "other";
  stage: "found" | "qualified" | "proposal_ready" | "approved" | "applied" | "interviewing" | "won" | "lost" | "passed";
  fit_score: number | null; budget_min: number | null; budget_max: number | null; currency: string;
  won_amount: number | null; created_at: string; stage_changed_at: string;
}

export interface Snapshot {
  team: Team;
  agents: Agent[]; activity: Activity[]; escalations: Escalation[];
  batches: Batch[]; leads: Lead[]; projects: Project[];
  deals: Deal[]; care: Care[]; milestones: Milestone[];
  gigs: Gig[];
  /** Projects a month (catalogue_terms.capacity), as the CRM's capacity meter uses. */
  capacityLimit: number;
}

export type Mode = "live" | "demo";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const liveConfigured = Boolean(URL && KEY);
export const CRM_URL = ((import.meta.env.VITE_CRM_URL as string | undefined) ?? "").replace(/\/+$/, "");
const CLAUDE_REPOS = ((import.meta.env.VITE_CLAUDE_REPOS as string | undefined)
  ?? "letty420gmc-arch/Grok-Bot-s-CRM-,letty420gmc-arch/Marvz-Studio-Agency-Bots-3d-World").split(",").map((s) => s.trim()).filter(Boolean);

// ---------------------------------------------------------------------------
// Offices: one world per team. The CRM separates teams itself (agents.team and
// Row Level Security), so the two built-in offices, the agency squad and the
// gigs team, share one CRM sign-in and each shows only its own team. Teams on
// another CRM project come from VITE_OFFICES and keep their own sign-in.
// ---------------------------------------------------------------------------
export interface Office {
  id: string; name: string; team: Team; url: string; key: string;
  /** Shows sample data when signed out. */
  demo?: boolean;
  /** The CRM this office's links open (defaults to VITE_CRM_URL). */
  crm?: string;
  /** A separate CRM project, so it keeps its own session. */
  external?: boolean;
}

const AGENCY_OFFICE: Office = {
  id: "agency", name: (import.meta.env.VITE_OFFICE_NAME as string | undefined) ?? "Marvz Studio", team: "agency",
  url: URL ?? "", key: KEY ?? "", demo: true,
};
const GIGS_OFFICE: Office = { id: "gigs", name: t("Job Hunting Office"), team: "gigs", url: URL ?? "", key: KEY ?? "", demo: true };

function envOffices(): Office[] {
  try {
    const raw = import.meta.env.VITE_OFFICES as string | undefined;
    return raw ? (JSON.parse(raw) as Office[]).map((o) => ({ ...o, team: o.team ?? "agency", external: true })) : [];
  } catch { return []; }
}
export function offices(): Office[] { return [AGENCY_OFFICE, GIGS_OFFICE, ...envOffices()]; }

/** Accepts office ids from links and older saves ("marvz" was the agency office's old id). */
export function findOffice(id: string | null | undefined): Office | undefined {
  if (!id) return undefined;
  const k = id.toLowerCase();
  return offices().find((o) => o.id === k) ?? (k === "marvz" || k === "main" ? AGENCY_OFFICE : undefined);
}

const STORE = "squad-world-offices";
let office: Office = AGENCY_OFFICE;
export const currentOffice = () => office;
export const isMainCrm = () => !office.external;
export function setOffice(id: string) { office = findOffice(id) ?? AGENCY_OFFICE; localStorage.setItem(STORE + "-current", office.id); }
export function lastOfficeId() { return localStorage.getItem(STORE + "-current"); }
export const officeLive = () => Boolean(office.url && office.key);

/** A link into this office's CRM, or "" when no CRM address is configured. */
export function crmLink(path: string) {
  const base = (office.crm ?? CRM_URL).replace(/\/+$/, "");
  // An explicit choice of language goes along, so the CRM opens in it too.
  return base ? base + path + (path && chosen ? `${path.includes("?") ? "&" : "?"}lang=${chosen}` : "") : "";
}

const clients = new Map<string, SupabaseClient>();
export function supabase() {
  if (!officeLive()) return null;
  // The built-in offices share one client (and one sign-in): the CRM decides what each team sees.
  const slot = office.external ? office.id : "main";
  let c = clients.get(slot);
  if (!c) {
    c = createClient(office.url, office.key, {
      auth: { persistSession: true, autoRefreshToken: true, ...(office.external ? { storageKey: `sb-squad-world-${office.id}` } : {}) },
    });
    clients.set(slot, c);
  }
  return c;
}

export async function currentSession(): Promise<Session | null> {
  const c = supabase();
  if (!c) return null;
  return (await c.auth.getSession()).data.session;
}
export async function signIn(email: string, password: string) {
  const c = supabase();
  if (!c) throw new Error(t("Live mode is not configured"));
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
/** Which agent or owner this sign-in is, as the CRM knows it. */
export async function myCode(): Promise<string | null> {
  const c = supabase(), uid = (await currentSession())?.user.id;
  if (!c || !uid) return null;
  const { data } = await c.from("agents").select("code").eq("auth_user_id", uid).limit(1);
  return data?.[0]?.code ?? null;
}
export async function signOut() { await supabase()?.auth.signOut(); }

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
/** Open escalations, matching the CRM's openEscalations() (with_letty kept for older CRMs). */
export const OPEN_ESC = ["open", "in_review", "with_marvin", "with_letty"];
export const isForOwner = (e: Escalation) => e.status === "with_marvin" || e.status === "with_letty";
const IN_FLIGHT = ["planning", "active", "at_risk"];

/** Keep the office's team and the owners (offices on an older CRM without teams keep everyone). */
const onTeam = (team: Team) => (a: Agent) => !a.team || a.team === team || a.team === "owners";

export function emptySnapshot(team: Team = office.team): Snapshot {
  return { team, agents: [], activity: [], escalations: [], batches: [], leads: [], projects: [], deals: [], care: [], milestones: [], gigs: [], capacityLimit: 4 };
}

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, cap = 5000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < cap; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw error;
    out.push(...(data as T[]));
    if ((data as T[]).length < 1000) break;
  }
  return out;
}

export async function loadLive(): Promise<Snapshot> {
  const c = supabase()!;
  const team = office.team;
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const agentsQ = c.from("agents").select("*").order("code");
  let activityQ = c.from("activity_log").select("id,agent_code,action,entity_type,summary,created_at,payload")
    .gte("created_at", since).order("created_at", { ascending: false }).limit(1000);
  if (!office.external) activityQ = activityQ.eq("team", team);

  if (team === "gigs") {
    const [agents, activity, gigs] = await Promise.all([
      agentsQ, activityQ,
      all<Gig>((a, b) => c.from("gigs").select("id,ref,title,platform,category,stage,fit_score,budget_min,budget_max,currency,won_amount,created_at,stage_changed_at")
        .order("created_at", { ascending: false }).order("id").range(a, b)),
    ]);
    for (const r of [agents, activity]) if (r.error) throw r.error;
    const snap = { ...emptySnapshot("gigs"), agents: (agents.data as Agent[]).filter(onTeam("gigs")), activity: (activity.data as Activity[]).reverse(), gigs };
    if (!snap.agents.some((a) => a.team === "gigs")) {
      throw new Error(t("This account can't see the gigs team. Sign in as Letty, Marvin or a gigs agent."));
    }
    return snap;
  }

  const [agents, activity, escalations, batches, leads, projects, deals, care, milestones, terms] = await Promise.all([
    agentsQ, activityQ,
    // Filter out closed ones rather than naming open statuses, so a renamed status can't break the query.
    c.from("escalations").select("id,ref,raised_by,title,severity,status,assigned_to,created_at")
      .not("status", "in", "(resolved,dismissed)").order("created_at", { ascending: false }),
    c.from("approval_batches").select("id,ref,status,submitted_by,submitted_at").eq("status", "pending"),
    all<Lead>((a, b) => c.from("leads").select("id,stage,owner_agent,stage_changed_at,created_at,manual_check").order("id").range(a, b)),
    c.from("projects").select("id,name,status,slot_month").limit(1000),
    all<Deal>((a, b) => c.from("deals").select("id,status,one_off_total_usd,monthly_total_usd,signed_at,created_by,created_at").order("id").range(a, b)),
    c.from("care_subscriptions").select("id,monthly_usd,status,renewal_date,included_until").eq("status", "active"),
    c.from("milestones").select("id,project_id,title,due_date,status,projects(name)").neq("status", "done")
      .order("due_date", { ascending: true }).limit(200),
    c.from("catalogue_terms").select("key,value").eq("key", "capacity"),
  ]);
  for (const r of [agents, activity, escalations, batches, projects, care, milestones]) if (r.error) throw r.error;
  const snap: Snapshot = {
    team: "agency",
    agents: (agents.data as Agent[]).filter(onTeam("agency")),
    activity: (activity.data as Activity[]).reverse(),
    escalations: escalations.data as Escalation[],
    batches: batches.data as Batch[],
    leads, deals, gigs: [],
    projects: projects.data as Project[],
    care: care.data as Care[],
    milestones: (milestones.data as unknown as (Omit<Milestone, "project"> & { projects: { name: string } | null })[])
      .map(({ projects: pr, ...m }) => ({ ...m, project: pr?.name ?? "" })),
    capacityLimit: capacityOf(terms.data as { key: string; value: unknown }[] | null),
  };
  if (!snap.agents.some((a) => a.team !== "owners")) {
    throw new Error(t("Signed in, but this account can't see the agency squad, so the CRM shows it nothing here."));
  }
  return snap;
}

function capacityOf(terms: { key: string; value: unknown }[] | null) {
  const v = terms?.find((t) => t.key === "capacity")?.value as { projects_per_month?: number } | undefined;
  return v?.projects_per_month ?? 4;
}

/** Live inserts into activity_log (the CRM publishes it to Realtime; RLS keeps each team's rows to itself). */
export function subscribeActivity(onRow: (a: Activity & { team?: string }) => void, onState: (s: string) => void) {
  const c = supabase()!;
  const team = office.team;
  const external = office.external;
  const ch = c.channel(`agent-world-activity-${office.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" },
      (p) => { const row = p.new as Activity & { team?: string }; if (external || !row.team || row.team === team) onRow(row); })
    .subscribe((s) => onState(s));
  return () => { c.removeChannel(ch); };
}

/** Bundled sample data, shifted so it always looks current. */
export function loadDemo(team: Team = office.team): Snapshot {
  if (team === "gigs") {
    const g = demoGigs();
    const owners = (demo as unknown as { agents: Agent[] }).agents.filter((a) => a.code === "letty" || a.code === "marvin")
      .map((a) => ({ ...a, team: "owners" as const }));
    return { ...emptySnapshot("gigs"), agents: [...g.agents, ...owners], activity: g.activity, gigs: g.gigs };
  }
  const d = demo as unknown as {
    agents: Agent[]; activity_log: Activity[]; escalations: Escalation[]; approval_batches: Batch[]; leads: Lead[];
    projects: Project[]; deals: Deal[]; care_subscriptions: Care[]; milestones: Milestone[]; catalogue_terms: { key: string; value: unknown }[];
  };
  const acts = d.activity_log;
  // Make the newest demo event "a few minutes ago".
  const newest = Math.max(...acts.map((a) => +new Date(a.created_at)));
  const shift = Date.now() - 4 * 60000 - newest;
  const t = (s: string) => new Date(+new Date(s) + shift).toISOString();
  const td = (s: string | null | undefined) => s ? new Date(+new Date(s.slice(0, 10) + "T12:00:00Z") + shift).toISOString().slice(0, 10) : null;
  return {
    team: "agency",
    agents: d.agents,
    activity: acts.map((a) => ({ ...a, created_at: t(a.created_at) })),
    escalations: d.escalations.filter((e) => OPEN_ESC.includes(e.status)).map((e) => ({ ...e, created_at: t(e.created_at) })),
    batches: d.approval_batches.filter((b) => b.status === "pending").map((b) => ({ ...b, submitted_at: t(b.submitted_at) })),
    leads: d.leads.map((l) => ({ ...l, created_at: l.created_at && t(l.created_at), stage_changed_at: t(l.stage_changed_at) })),
    projects: d.projects.map((p) => ({ ...p, slot_month: td(p.slot_month) })),
    deals: d.deals.map((x) => ({ ...x, created_at: t(x.created_at), signed_at: x.signed_at && t(x.signed_at) })),
    care: d.care_subscriptions.filter((x) => x.status === "active").map((x) => ({ ...x, renewal_date: td(x.renewal_date), included_until: td(x.included_until) })),
    milestones: d.milestones.filter((m) => m.status !== "done").map((m) => ({ ...m, due_date: td(m.due_date) }))
      .sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? "")),
    gigs: [],
    capacityLimit: capacityOf(d.catalogue_terms),
  };
}

// ---------------------------------------------------------------------------
// Claude: not a CRM agent, so its live activity is the commits it ships to
// Letty's repos (every Claude commit carries a "Co-Authored-By: Claude" line).
// ---------------------------------------------------------------------------
export const CLAUDE: Agent = {
  code: "claude", name: "Claude", kind: "ai", title: "Builder",
  description: "Builds and ships the squad's tools: the CRM, this world, and whatever Letty asks for next.",
  color: "#d97757", active: true,
};

type GhCommit = { sha: string; commit: { message: string; author: { date: string } } };
const CLAUDE_RE = /co-authored-by:\s*claude|claude-session:/i;
const headCache: Record<string, GhCommit[]> = JSON.parse(sessionStorage.getItem("gh-heads") ?? "{}");

async function gh<T>(path: string): Promise<T | null> {
  const r = await fetch(`https://api.github.com${path}`, { headers: { Accept: "application/vnd.github+json" } });
  return r.ok ? r.json() as Promise<T> : null;
}

/**
 * Claude's work lands on claude/* branches as well as the default branch, so read the
 * repo's push events (all branches), then each pushed head's history. Commits are
 * immutable, so heads are cached and a refresh usually costs one API call per repo
 * (GitHub allows 60 unauthenticated calls an hour).
 */
async function claudeCommits(repo: string): Promise<GhCommit[]> {
  type Ev = { type: string; created_at: string; payload: { head?: string; ref?: string; commits?: { sha: string; message: string }[] } };
  const events = await gh<Ev[]>(`/repos/${repo}/events?per_page=100`);
  if (!events) return (await gh<GhCommit[]>(`/repos/${repo}/commits?per_page=30`)) ?? [];
  const out: GhCommit[] = [];
  for (const e of events.filter((x) => x.type === "PushEvent").slice(0, 12)) {
    if (e.payload.commits?.length) {
      out.push(...e.payload.commits.map((c) => ({ sha: c.sha, commit: { message: c.message, author: { date: e.created_at } } })));
    } else if (e.payload.head) {
      const head = e.payload.head;
      headCache[head] ??= (await gh<GhCommit[]>(`/repos/${repo}/commits?sha=${head}&per_page=15`)) ?? [];
      out.push(...headCache[head]);
    }
  }
  try { sessionStorage.setItem("gh-heads", JSON.stringify(headCache)); } catch { /* full */ }
  return out;
}

export async function loadClaude(): Promise<Activity[]> {
  const seen = new Map<string, Activity>();
  await Promise.all(CLAUDE_REPOS.map(async (repo) => {
    try {
      for (const c of await claudeCommits(repo)) {
        if (seen.has(c.sha) || !CLAUDE_RE.test(c.commit.message)) continue;
        seen.set(c.sha, {
          id: `gh-${c.sha}`, agent_code: "claude", action: "commit", entity_type: "repo",
          summary: `${repo.split("/")[1].replace(/-+$/, "")}: ${c.commit.message.split("\n")[0]}`,
          created_at: c.commit.author.date,
        });
      }
    } catch { /* offline or rate-limited: Claude just shows as idle */ }
  }));
  return [...seen.values()].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
}

// ---------------------------------------------------------------------------
// CRM metrics: the same formulas as Squad CRM's src/lib/metrics.ts, so the
// world's numbers match the CRM's Overview and Gigs pages.
// ---------------------------------------------------------------------------
const todayIso = () => new Date().toISOString().slice(0, 10);

export function mrr(subs: Care[]) {
  const active = subs.filter((s) => s.status === "active");
  const billing = active.filter((s) => !s.included_until || s.included_until <= todayIso());
  return {
    billing: billing.reduce((a, s) => a + Number(s.monthly_usd), 0),
    committed: active.reduce((a, s) => a + Number(s.monthly_usd), 0),
  };
}

export function dealStats(deals: Deal[]) {
  const won = deals.filter((d) => d.status === "signed");
  const lost = deals.filter((d) => d.status === "lost");
  const open = deals.filter((d) => ["draft", "quoted", "proposed"].includes(d.status));
  const month = todayIso().slice(0, 7);
  return {
    winRate: won.length + lost.length ? won.length / (won.length + lost.length) : null,
    pipelineValue: open.reduce((a, d) => a + Number(d.one_off_total_usd), 0),
    avgDeal: won.length ? won.reduce((a, d) => a + Number(d.one_off_total_usd), 0) / won.length : null,
    wonValue: won.reduce((a, d) => a + Number(d.one_off_total_usd), 0),
    signedThisMonth: won.filter((d) => (d.signed_at ?? "").startsWith(month)).reduce((a, d) => a + Number(d.one_off_total_usd), 0),
    won: won.length, lost: lost.length, open: open.length,
  };
}

export function capacity(projects: Project[], limit = 4, month = todayIso().slice(0, 7)) {
  const used = projects.filter((p) => (p.slot_month ?? "").slice(0, 7) === month).length;
  return { month, used, limit, remaining: Math.max(limit - used, 0) };
}

export const isSlipping = (m: Milestone) => m.status === "slipped" || (m.status !== "done" && !!m.due_date && m.due_date < todayIso());

export function gigStats(gigs: Gig[]) {
  const by = (s: Gig["stage"]) => gigs.filter((g) => g.stage === s);
  const won = by("won");
  const applied = gigs.filter((g) => ["applied", "interviewing", "won", "lost"].includes(g.stage));
  return {
    total: gigs.length,
    open: gigs.filter((g) => !["won", "lost", "passed"].includes(g.stage)).length,
    awaiting: by("proposal_ready").length,
    applied: applied.length,
    won: won.length,
    wonValue: won.reduce((s, g) => s + Number(g.won_amount ?? 0), 0),
    winRate: applied.length ? won.length / applied.length : null,
    by,
  };
}

/** The CRM's pipeline stages, in order, with the agent who works each. */
export const STAGES: { key: string; label: string; owner: string }[] = [
  { key: "held", label: t("Held"), owner: "hunter" }, { key: "found", label: t("Found"), owner: "hunter" },
  { key: "screened", label: t("Screened"), owner: "jordan" }, { key: "draft_ready", label: t("Draft ready"), owner: "jordan" },
  { key: "approved", label: t("Approved"), owner: "marvin" }, { key: "sent", label: t("Sent"), owner: "jordan" },
  { key: "replied", label: t("Replied"), owner: "jordan" }, { key: "discovery", label: t("Discovery"), owner: "quinn" },
  { key: "proposal", label: t("Proposal"), owner: "quinn" }, { key: "signed", label: t("Signed"), owner: "quinn" },
  { key: "in_delivery", label: t("In delivery"), owner: "dana" }, { key: "delivered", label: t("Delivered"), owner: "dana" },
  { key: "care_plan", label: t("Care plan"), owner: "dana" },
];
export const GIG_STAGES: { key: Gig["stage"]; label: string; owner: string }[] = [
  { key: "found", label: t("Found"), owner: "gig_qualifier" }, { key: "qualified", label: t("Qualified"), owner: "gig_bidder" },
  { key: "proposal_ready", label: t("Awaiting Marvin"), owner: "marvin" }, { key: "approved", label: t("Approved"), owner: "gig_bidder" },
  { key: "applied", label: t("Applied"), owner: "gig_bidder" }, { key: "interviewing", label: t("Interviewing"), owner: "gig_bidder" },
  { key: "won", label: t("Won"), owner: "gig_lead" },
];

// ---------------------------------------------------------------------------
// Derived state per agent
// ---------------------------------------------------------------------------
export type Status = "working" | "recent" | "idle" | "blocked" | "waiting";

export interface AgentState {
  agent: Agent;
  status: Status;
  statusText: string;
  last: Activity | null;
  recent: Activity[];
  today: number;
  week: number;
  stats: { label: string; value: string | number; warn?: boolean }[];
  /** Start of the current run of work (actions less than 30 min apart), if the agent is in one. */
  onTaskSince: string | null;
  /** Tokens the agent reported in activity payloads today; null when it reports none. */
  tokensToday: number | null;
  tokensWeek: number | null;
  /** Actions per local hour of day over the last 14 days: the agent's real working rhythm. */
  hourly: number[];
  /** Actions per day, oldest first, last 7 days. */
  daily: number[];
  upNext: { when: string; what: string; warn?: boolean }[];
}

export interface Kpi { label: string; value: string; warn?: boolean; href?: string }

/** The top bar: the same headline numbers as the CRM's Overview (agency) or Gigs page (gigs). */
export function kpis(snap: Snapshot, states: AgentState[]): Kpi[] {
  const ai = states.filter((s) => s.agent.kind === "ai");
  const working: Kpi = { label: t("Working now"), value: `${ai.filter((s) => s.status === "working").length}/${ai.length}` };
  const actions: Kpi = { label: t("Actions today"), value: String(sum(ai.map((s) => s.today))), href: snap.team === "gigs" ? "/gigs" : "/activity" };
  if (snap.team === "gigs") {
    const g = gigStats(snap.gigs);
    return [working, actions,
      { label: t("Open gigs"), value: String(g.open), href: "/gigs" },
      { label: t("Applied"), value: String(g.applied), href: "/gigs" },
      { label: t("Won"), value: g.won ? `${g.won} · ${usd(g.wonValue)}` : "0", href: "/gigs" },
      { label: t("Win rate"), value: pct(g.winRate), href: "/gigs" },
      { label: t("Needs Marvin"), value: String(g.awaiting), warn: g.awaiting > 0, href: "/gigs" },
    ];
  }
  const ds = dealStats(snap.deals);
  const m = mrr(snap.care);
  const cap = capacity(snap.projects, snap.capacityLimit);
  const owner = snap.batches.length + snap.escalations.filter(isForOwner).length;
  return [working, actions,
    { label: t("Open pipeline"), value: usd(ds.pipelineValue), href: "/deals" },
    { label: t("MRR"), value: usd(m.billing), href: "/revenue" },
    { label: t("Win rate"), value: pct(ds.winRate), href: "/revenue" },
    { label: t("Capacity"), value: `${cap.used}/${cap.limit}`, warn: cap.remaining === 0, href: "/projects" },
    { label: t("Needs Marvin"), value: String(owner), warn: owner > 0, href: "/approvals" },
  ];
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
export const usd = (n: number) => n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${Math.round(n)}`;
export const pct = (x: number | null) => x === null ? "–" : `${Math.round(x * 100)}%`;

/** Token counts, if an agent's bot includes them in the RPC payload (tokens, total_tokens or usage.total_tokens). */
export function tokensOf(a: Activity): number | null {
  const p = a.payload as Record<string, unknown> | null | undefined;
  if (!p) return null;
  const u = p.usage as Record<string, unknown> | undefined;
  const v = p.tokens ?? p.total_tokens ?? u?.total_tokens ?? (u && (Number(u.input_tokens ?? 0) + Number(u.output_tokens ?? 0)) || undefined);
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const STATUS_LABEL: Record<Status, string> = {
  working: t("Working now"), recent: t("Active recently"), idle: t("Idle"),
  blocked: t("Needs help"), waiting: t("Waiting on you"),
};

const ago = (iso: string) => Date.now() - +new Date(iso);

const ACTION_VERB: Record<string, string> = {
  create_lead: "Logging a new lead", create_leads_bulk: "Uploading a lead batch", update_lead: "Updating a lead",
  screen_lead: "Screening a lead", create_draft: "Writing an outreach draft", submit_draft_batch: "Sending drafts to Marvin",
  log_send: "Sending approved outreach", log_reply: "Handing a reply to Quinn", add_do_not_contact: "Blocking a contact",
  add_discovery_note: "Taking discovery notes", quote_deal: "Pricing a deal", create_deal: "Building a deal",
  create_proposal: "Writing a proposal", sign_deal: "Closing a deal", create_scope: "Scoping a project",
  create_project: "Kicking off a project", update_milestone: "Updating milestones", update_deliverable: "Checking deliverables",
  record_payment: "Recording a payment", complete_project: "Signing off a project", record_testimonial: "Collecting a testimonial",
  add_referral: "Logging a referral", start_care_plan: "Starting a care plan", log_care_hours: "Logging care hours",
  add_lesson: "Writing a lesson", raise_escalation: "Raising an escalation", update_escalation: "Handling an escalation",
  record_approval: "Recording an approval", stage_change: "Moving a lead", advance_stage: "Moving a lead",
  set_manual_check: "Quality-checking a lead", hold_lead: "Holding a lead", link_leads: "Linking duplicate leads",
  post_message: "Posting to team chat", answer_chat: "Answering in team chat", answer_prompt: "Answering a question", import_history: "Importing past work",
  create_gig: "Logging a new gig", import_gig: "Importing a past gig", update_gig: "Updating a gig",
  gig_qualified: "Qualifying a gig", gig_passed: "Passing on a gig", gig_proposal_ready: "Sending a proposal to Marvin",
  gig_approved: "Approving a proposal", gig_applied: "Applying to a gig", gig_interviewing: "Interviewing for a gig",
  gig_won: "Winning a gig", gig_lost: "Closing a lost gig", gig_found: "Reopening a gig",
  commit: "Shipping code",
  create_follow_up: "Writing a follow-up", revise_draft: "Revising a draft", hold_draft: "Holding a draft", release_draft: "Releasing a draft",
  release_lead: "Releasing a lead", clear_lead_link: "Clearing a duplicate link", delete_lead: "Deleting a lead", request_recheck: "Asking for a new check",
  create_lead_blocked: "Blocked on a duplicate lead", create_lead_refused_region: "Refused a lead's region", set_city_lane: "Choosing a city's lane",
  set_draft_recipient: "Setting a draft's recipient", set_lead_compliance: "Checking compliance", set_company_profile: "Profiling a company",
  update_company_details: "Updating company details", update_contact_details: "Updating contact details", mark_batch_reminded: "Reminding about a batch",
  set_outreach_rule: "Changing an outreach rule", set_outreach_settings: "Changing outreach settings", set_gig_agent_profile: "Setting up an agent", reset_login: "Resetting a login",
};
export const verb = (action: string) => t(ACTION_VERB[action] ?? action.replace(/_/g, " "));

export function deriveStates(snap: Snapshot, claude: Activity[], withClaude = true): AgentState[] {
  const agents = [...snap.agents.filter((a) => a.active || a.kind === "ai"), ...(withClaude ? [CLAUDE] : [])];
  const all = [...snap.activity, ...claude];
  const openEsc = snap.escalations;
  const leadsBy = (stages: string[]) => snap.leads.filter((l) => stages.includes(l.stage)).length;
  const g = gigStats(snap.gigs);
  const gigsIn = (...stages: Gig["stage"][]) => snap.gigs.filter((x) => stages.includes(x.stage));
  const day = 86400000;
  const gigsTeam = snap.team === "gigs";
  // What is waiting on Marvin, the sole approver
  const forMarvin = gigsTeam ? g.awaiting : snap.batches.length + openEsc.filter(isForOwner).length;

  return agents.map((agent) => {
    const mine = all.filter((a) => a.agent_code === agent.code)
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
    const last = mine[0] ?? null;
    const today = mine.filter((a) => ago(a.created_at) < day).length;
    const week = mine.filter((a) => ago(a.created_at) < 7 * day).length;
    const raised = openEsc.filter((e) => e.raised_by === agent.code);
    const thisWeek = (re: RegExp) => mine.filter((a) => re.test(a.action) && ago(a.created_at) < 7 * day).length;

    let stats: AgentState["stats"] = [];
    switch (agent.code) {
      case "hunter": stats = [
        { label: t("New leads (found)"), value: leadsBy(["found"]) },
        { label: t("Leads logged this week"), value: thisWeek(/create_lead/) },
      ]; break;
      case "jordan": stats = [
        { label: t("To screen / draft"), value: leadsBy(["screened", "draft_ready"]) },
        { label: t("Batches awaiting Marvin"), value: snap.batches.length, warn: snap.batches.length > 0 },
        { label: t("Sent, waiting reply"), value: leadsBy(["approved", "sent"]) },
      ]; break;
      case "quinn": stats = [
        { label: t("In discovery"), value: leadsBy(["replied", "discovery"]) },
        { label: t("Proposals out"), value: leadsBy(["proposal"]) },
      ]; break;
      case "dana": {
        const inFlight = snap.projects.filter((p) => IN_FLIGHT.includes(p.status));
        const risk = inFlight.filter((p) => p.status === "at_risk").length;
        stats = [
          { label: t("Projects in flight"), value: inFlight.length },
          { label: t("At risk"), value: risk, warn: risk > 0 },
          { label: t("On care plans"), value: leadsBy(["care_plan"]) },
        ]; break;
      }
      case "top_g": stats = [
        { label: t("Open escalations"), value: openEsc.length, warn: openEsc.length > 0 },
        { label: t("With Marvin"), value: openEsc.filter(isForOwner).length },
      ]; break;
      case "gig_lead": stats = [
        { label: t("Open gigs"), value: g.open },
        { label: t("Won"), value: g.won ? `${g.won} · ${usd(g.wonValue)}` : 0 },
        { label: t("Win rate"), value: pct(g.winRate) },
      ]; break;
      case "gig_scout": stats = [
        { label: t("New gigs to qualify"), value: gigsIn("found").length },
        { label: t("Gigs logged this week"), value: thisWeek(/create_gig|import_gig/) },
      ]; break;
      case "gig_qualifier": stats = [
        { label: t("To qualify"), value: gigsIn("found").length },
        { label: t("Qualified this week"), value: thisWeek(/gig_qualified/) },
        { label: t("Passed this week"), value: thisWeek(/gig_passed/) },
      ]; break;
      case "gig_bidder": stats = [
        { label: t("Proposals to write"), value: gigsIn("qualified").length },
        { label: t("With Marvin"), value: g.awaiting, warn: g.awaiting > 0 },
        { label: t("Applied / interviewing"), value: gigsIn("applied", "interviewing").length },
      ]; break;
      case "marvin": stats = gigsTeam ? [
        { label: t("Proposals to approve"), value: g.awaiting, warn: g.awaiting > 0 },
      ] : [
        { label: t("Batches to approve"), value: snap.batches.length, warn: snap.batches.length > 0 },
        { label: t("Escalations for you"), value: openEsc.filter(isForOwner).length },
      ]; break;
      case "letty": stats = [
        { label: t("Waiting on Marvin"), value: forMarvin },
      ]; break;
      case "claude": stats = [
        { label: t("Commits this week"), value: week },
      ]; break;
    }
    stats.push({ label: t("Actions today"), value: today });

    // Current run of work: walk back through actions while gaps stay under 30 minutes.
    let onTaskSince: string | null = null;
    if (last && ago(last.created_at) < 30 * 60000) {
      onTaskSince = last.created_at;
      for (let i = 1; i < mine.length; i++) {
        if (+new Date(mine[i - 1].created_at) - +new Date(mine[i].created_at) > 30 * 60000) break;
        onTaskSince = mine[i].created_at;
      }
    }
    const tok = (since: number) => {
      const xs = mine.filter((a) => ago(a.created_at) < since).map(tokensOf).filter((n): n is number => n !== null);
      return xs.length ? sum(xs) : null;
    };
    const hourly = new Array(24).fill(0);
    mine.filter((a) => ago(a.created_at) < 14 * day).forEach((a) => hourly[new Date(a.created_at).getHours()]++);
    const daily = new Array(7).fill(0);
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    mine.forEach((a) => {
      const d = Math.floor((+midnight - +new Date(a.created_at)) / day) + 1;
      const i = 6 - Math.max(0, d);
      if (i >= 0 && i < 7) daily[i]++;
    });

    const upNext: AgentState["upNext"] = [];
    const gigLine = (x: Gig) => `GIG-${x.ref}: ${x.title}`;
    switch (agent.code) {
      case "dana":
        snap.milestones.slice(0, 5).forEach((m) => upNext.push({
          when: m.due_date ? shortDate(m.due_date) : t("No date"), what: `${m.title} · ${m.project}`, warn: isSlipping(m),
        }));
        snap.care.filter((c) => c.renewal_date).slice(0, 2).forEach((c) => upNext.push({ when: shortDate(c.renewal_date!), what: t("Care plan renewal") }));
        break;
      case "jordan":
        snap.batches.forEach((b) => upNext.push({ when: timeAgo(b.submitted_at), what: t("Batch #{0} waiting for Marvin's approval", b.ref), warn: true }));
        if (leadsBy(["screened"])) upNext.push({ when: t("Queue"), what: t("{0} screened leads to draft", leadsBy(["screened"])) });
        if (leadsBy(["found"])) upNext.push({ when: t("Queue"), what: t("{0} new leads to screen", leadsBy(["found"])) });
        break;
      case "quinn":
        if (leadsBy(["replied"])) upNext.push({ when: t("Queue"), what: t("{0} replies to follow up", leadsBy(["replied"])) });
        if (leadsBy(["proposal"])) upNext.push({ when: t("Waiting"), what: t("{0} proposals out with clients", leadsBy(["proposal"])) });
        break;
      case "top_g": case "letty": case "marvin":
        if (gigsTeam) {
          gigsIn("proposal_ready").forEach((x) => upNext.push({ when: t("Approve"), what: gigLine(x), warn: true }));
          break;
        }
        openEsc.filter((e) => agent.code === "top_g" || isForOwner(e))
          .forEach((e) => upNext.push({ when: t(e.severity), what: `E-${e.ref}: ${e.title}`, warn: e.severity === "high" || e.severity === "urgent" }));
        if (agent.code !== "top_g") snap.batches.forEach((b) => upNext.push({ when: t("Approve"), what: t("Outreach batch #{0} from Jordan", b.ref), warn: true }));
        break;
      case "hunter":
        if (leadsBy(["held"])) upNext.push({ when: t("On hold"), what: t("{0} leads waiting on details", leadsBy(["held"])) });
        break;
      case "gig_qualifier": case "gig_scout":
        gigsIn("found").slice(0, 5).forEach((x) => upNext.push({ when: t("Qualify"), what: gigLine(x) }));
        break;
      case "gig_bidder":
        gigsIn("approved").forEach((x) => upNext.push({ when: t("Apply"), what: gigLine(x), warn: true }));
        gigsIn("qualified").slice(0, 4).forEach((x) => upNext.push({ when: t("Write"), what: gigLine(x) }));
        break;
      case "gig_lead":
        gigsIn("interviewing").forEach((x) => upNext.push({ when: t("Interview"), what: gigLine(x) }));
        if (g.awaiting) upNext.push({ when: "Marvin", what: t("{0} proposal{1|s} waiting for approval", g.awaiting, g.awaiting > 1), warn: true });
        break;
    }

    let status: Status;
    let statusText: string;
    const urgent = raised.find((e) => e.severity === "urgent" || e.severity === "high");
    if (agent.code === "marvin" && forMarvin) {
      status = "waiting"; statusText = t("{0} thing{1|s} waiting for a decision", forMarvin, forMarvin > 1);
    } else if (agent.kind === "human") {
      status = last && ago(last.created_at) < 15 * 60000 ? "working" : "idle";
      statusText = last ? verb(last.action) : t("Nothing waiting");
    } else if (urgent) {
      status = "blocked"; statusText = t("Escalated: {0}", urgent.title);
    } else if (last && ago(last.created_at) < 15 * 60000) {
      status = "working"; statusText = verb(last.action);
    } else if (last && ago(last.created_at) < 6 * 3600000) {
      status = "recent"; statusText = t("Last: {0}", verb(last.action).toLowerCase());
    } else {
      status = "idle"; statusText = last ? t("Last seen {0}", timeAgo(last.created_at)) : t("No activity yet");
    }
    return {
      agent, status, statusText, last, recent: mine.slice(0, 12), today, week, stats,
      onTaskSince, tokensToday: tok(day), tokensWeek: tok(7 * day), hourly, daily, upNext,
    };
  });
}

export function shortDate(d: string) {
  return new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString(LOCALE, { month: "short", day: "numeric" });
}
export function duration(iso: string) {
  const m = Math.max(1, Math.round(ago(iso) / 60000));
  return m < 60 ? t("{0}m", m) : t("{0}h {1}m", Math.floor(m / 60), m % 60);
}

export function timeAgo(iso: string) {
  const s = Math.max(0, Math.round(ago(iso) / 1000));
  if (s < 60) return t("just now");
  const m = Math.round(s / 60); if (m < 60) return t("{0}m ago", m);
  const h = Math.round(m / 60); if (h < 48) return t("{0}h ago", h);
  return t("{0}d ago", Math.round(h / 24));
}

/** Who a piece of work is handed to, so the world can fly a packet between stations. */
const STAGE_OWNER: Record<string, string> = {
  found: "hunter", screened: "jordan", draft_ready: "jordan", approved: "jordan", sent: "jordan",
  replied: "quinn", discovery: "quinn", proposal: "quinn",
  signed: "dana", in_delivery: "dana", delivered: "dana", care_plan: "dana",
};

export function handoffTarget(a: Activity): string | null {
  if (a.action === "stage_change" || a.action === "advance_stage") {
    const to = STAGE_OWNER[String((a.payload as { to?: string } | null)?.to ?? "")];
    return to && to !== a.agent_code ? to : null;
  }
  switch (a.action) {
    case "create_lead": case "create_leads_bulk": return "jordan";
    case "submit_draft_batch": return "marvin";
    case "log_reply": return "quinn";
    case "sign_deal": return "dana";
    case "raise_escalation": return "top_g";
    case "record_approval": return "jordan";
    case "add_lesson": return "hunter";
    case "update_escalation": return a.agent_code === "top_g" ? "marvin" : null;
    // the gigs team: Scout → Qualifier → Bidder → Marvin → Bidder → Gig Lead
    case "create_gig": case "import_gig": return "gig_qualifier";
    case "gig_qualified": return "gig_bidder";
    case "gig_proposal_ready": return "marvin";
    case "gig_approved": return "gig_bidder";
    case "gig_won": case "gig_lost": return "gig_lead";
    default: return null;
  }
}
