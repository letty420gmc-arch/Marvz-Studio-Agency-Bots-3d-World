import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import demo from "./demo.json";

// ---------------------------------------------------------------------------
// Types (the slice of Squad CRM's schema the world needs)
// ---------------------------------------------------------------------------
export interface Agent {
  code: string; name: string; kind: "human" | "ai"; title: string;
  description: string | null; color: string; active: boolean;
}
export interface Activity {
  id: number | string; agent_code: string | null; action: string;
  entity_type: string | null; summary: string; created_at: string;
  payload?: Record<string, unknown> | null;
}
export interface Escalation {
  id: string; ref: number; raised_by: string; title: string;
  severity: "low" | "medium" | "high" | "urgent";
  status: "open" | "in_review" | "with_letty" | "resolved" | "dismissed";
  assigned_to: string; created_at: string;
}
export interface Batch { id: string; ref: number; status: string; submitted_by: string | null; submitted_at: string }
export interface Lead { id: string; stage: string; owner_agent: string | null; stage_changed_at: string }
export interface Project { id: string; name: string; status: string }
export interface Deal {
  id: string; status: string; one_off_total_usd: number; monthly_total_usd: number;
  signed_at: string | null; created_by: string | null; created_at: string;
}
export interface Care { id: string; monthly_usd: number; status: string; renewal_date: string | null }
export interface Milestone { id: string; project: string; title: string; due_date: string | null; status: string }

export interface Snapshot {
  agents: Agent[]; activity: Activity[]; escalations: Escalation[];
  batches: Batch[]; leads: Lead[]; projects: Project[];
  deals: Deal[]; care: Care[]; milestones: Milestone[];
}

export type Mode = "live" | "demo";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const liveConfigured = Boolean(URL && KEY);
export const CRM_URL = (import.meta.env.VITE_CRM_URL as string | undefined) ?? "";
const CLAUDE_REPOS = ((import.meta.env.VITE_CLAUDE_REPOS as string | undefined)
  ?? "letty420gmc-arch/Grok-Bot-s-CRM-,letty420gmc-arch/Marvz-Studio-Agency-Bots-3d-World").split(",").map((s) => s.trim()).filter(Boolean);

// ---------------------------------------------------------------------------
// Offices: one world per agent team. Each office signs in with its own CRM
// account and keeps its own session, so it only ever shows what that account
// can see; teams never mix. Offices come from VITE_OFFICES (JSON, for teams on
// another CRM project) plus ones Letty adds in the app (same CRM, other account).
// ---------------------------------------------------------------------------
export interface Office { id: string; name: string; url: string; key: string; demo?: boolean; builtin?: boolean }

const MAIN_OFFICE: Office = {
  id: "marvz", name: (import.meta.env.VITE_OFFICE_NAME as string | undefined) ?? "Marvz Studio",
  url: URL ?? "", key: KEY ?? "", demo: true, builtin: true,
};
function envOffices(): Office[] {
  try {
    const raw = import.meta.env.VITE_OFFICES as string | undefined;
    return raw ? (JSON.parse(raw) as Office[]).map((o) => ({ ...o, builtin: true })) : [];
  } catch { return []; }
}
const STORE = "squad-world-offices";
function savedOffices(): Office[] {
  try { return (JSON.parse(localStorage.getItem(STORE) ?? "[]") as { id: string; name: string }[]).map((o) => ({ ...o, url: URL ?? "", key: KEY ?? "" })); }
  catch { return []; }
}
export function offices(): Office[] { return [MAIN_OFFICE, ...envOffices(), ...savedOffices()]; }
export function addOffice(name: string): Office {
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Date.now().toString(36);
  const list = savedOffices().map(({ id, name }) => ({ id, name }));
  localStorage.setItem(STORE, JSON.stringify([...list, { id, name }]));
  return offices().find((o) => o.id === id)!;
}
export async function removeOffice(id: string) {
  await clients.get(id)?.auth.signOut();
  clients.delete(id);
  localStorage.setItem(STORE, JSON.stringify(savedOffices().filter((o) => o.id !== id).map(({ id, name }) => ({ id, name }))));
}

let office: Office = MAIN_OFFICE;
export const currentOffice = () => office;
export function setOffice(id: string) { office = offices().find((o) => o.id === id) ?? MAIN_OFFICE; localStorage.setItem(STORE + "-current", office.id); }
export function lastOfficeId() { return localStorage.getItem(STORE + "-current"); }
export const officeLive = () => Boolean(office.url && office.key);

const clients = new Map<string, SupabaseClient>();
export function supabase() {
  if (!officeLive()) return null;
  let c = clients.get(office.id);
  if (!c) {
    // The main office keeps Supabase's default storage key; every other office gets its own session slot.
    c = createClient(office.url, office.key, {
      auth: { persistSession: true, autoRefreshToken: true, ...(office.builtin && office.id === MAIN_OFFICE.id ? {} : { storageKey: `sb-squad-world-${office.id}` }) },
    });
    clients.set(office.id, c);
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
  if (!c) throw new Error("Live mode is not configured");
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function signOut() { await supabase()?.auth.signOut(); }

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
const OPEN_ESC = ["open", "in_review", "with_letty"];

export async function loadLive(): Promise<Snapshot> {
  const c = supabase()!;
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const [agents, activity, escalations, batches, leads, projects, deals, care, milestones] = await Promise.all([
    c.from("agents").select("code,name,kind,title,description,color,active").order("code"),
    c.from("activity_log").select("id,agent_code,action,entity_type,summary,created_at,payload")
      .gte("created_at", since).order("created_at", { ascending: false }).limit(400),
    c.from("escalations").select("id,ref,raised_by,title,severity,status,assigned_to,created_at")
      .in("status", OPEN_ESC).order("created_at", { ascending: false }),
    c.from("approval_batches").select("id,ref,status,submitted_by,submitted_at").eq("status", "pending"),
    c.from("leads").select("id,stage,owner_agent,stage_changed_at").limit(1000),
    c.from("projects").select("id,name,status").in("status", ["planning", "active", "at_risk"]),
    c.from("deals").select("id,status,one_off_total_usd,monthly_total_usd,signed_at,created_by,created_at").limit(1000),
    c.from("care_subscriptions").select("id,monthly_usd,status,renewal_date").eq("status", "active"),
    c.from("milestones").select("id,title,due_date,status,projects(name)").neq("status", "done")
      .order("due_date", { ascending: true }).limit(60),
  ]);
  for (const r of [agents, activity, escalations, batches, leads, projects, deals, care, milestones]) if (r.error) throw r.error;
  const snap: Snapshot = {
    agents: agents.data as Agent[],
    activity: (activity.data as Activity[]).reverse(),
    escalations: escalations.data as Escalation[],
    batches: batches.data as Batch[],
    leads: leads.data as Lead[],
    projects: projects.data as Project[],
    deals: deals.data as Deal[],
    care: care.data as Care[],
    milestones: (milestones.data as unknown as (Omit<Milestone, "project"> & { projects: { name: string } | null })[])
      .map(({ projects: pr, ...m }) => ({ ...m, project: pr?.name ?? "" })),
  };
  if (!snap.agents.length) {
    throw new Error("Signed in, but this account is not a squad member, so the CRM shows it nothing.");
  }
  return snap;
}

/** Live inserts into activity_log (the CRM already publishes it to Realtime). */
export function subscribeActivity(onRow: (a: Activity) => void, onState: (s: string) => void) {
  const c = supabase()!;
  const ch = c.channel(`agent-world-activity-${office.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" },
      (p) => onRow(p.new as Activity))
    .subscribe((s) => onState(s));
  return () => { c.removeChannel(ch); };
}

/** Bundled sample data from the CRM's demo export, shifted so it always looks current. */
export function loadDemo(): Snapshot {
  const d = demo as unknown as Snapshot & {
    activity_log: Activity[]; approval_batches: Batch[]; care_subscriptions: Care[]; exported_at: string;
  };
  const acts = d.activity_log;
  // Make the newest demo event "a few minutes ago".
  const newest = Math.max(...acts.map((a) => +new Date(a.created_at)));
  const shift = Date.now() - 4 * 60000 - newest;
  const t = (s: string) => new Date(+new Date(s) + shift).toISOString();
  const td = (s: string | null) => s && new Date(+new Date(s + "T12:00:00Z") + shift).toISOString().slice(0, 10);
  return {
    agents: d.agents,
    activity: acts.map((a) => ({ ...a, created_at: t(a.created_at) })),
    escalations: d.escalations.filter((e) => OPEN_ESC.includes(e.status)).map((e) => ({ ...e, created_at: t(e.created_at) })),
    batches: d.approval_batches.filter((b) => b.status === "pending"),
    leads: d.leads,
    projects: d.projects.filter((p) => ["planning", "active", "at_risk"].includes(p.status)),
    deals: d.deals.map((x) => ({ ...x, created_at: t(x.created_at), signed_at: x.signed_at && t(x.signed_at) })),
    care: d.care_subscriptions.filter((x) => x.status === "active").map((x) => ({ ...x, renewal_date: td(x.renewal_date) })),
    milestones: d.milestones.map((m) => ({ ...m, due_date: td(m.due_date) }))
      .sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? "")),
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

export interface Kpis {
  pipelineUsd: number; signedMonthUsd: number; mrrUsd: number; winRate: number | null;
  actionsToday: number; workingNow: number; openEscalations: number; awaitingLetty: number;
}

export function kpis(snap: Snapshot, states: AgentState[]): Kpis {
  const month = new Date().toISOString().slice(0, 7);
  const signed = snap.deals.filter((d) => d.status === "signed");
  const lost = snap.deals.filter((d) => d.status === "lost");
  return {
    pipelineUsd: sum(snap.deals.filter((d) => d.status === "quoted" || d.status === "proposed").map((d) => +d.one_off_total_usd)),
    signedMonthUsd: sum(signed.filter((d) => (d.signed_at ?? "").startsWith(month)).map((d) => +d.one_off_total_usd)),
    mrrUsd: sum(snap.care.map((c) => +c.monthly_usd)),
    winRate: signed.length + lost.length ? signed.length / (signed.length + lost.length) : null,
    actionsToday: sum(states.filter((s) => s.agent.kind === "ai").map((s) => s.today)),
    workingNow: states.filter((s) => s.status === "working").length,
    openEscalations: snap.escalations.length,
    awaitingLetty: snap.batches.length + snap.escalations.filter((e) => e.status === "with_letty").length,
  };
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);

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
  working: "Working now", recent: "Active recently", idle: "Idle",
  blocked: "Needs help", waiting: "Waiting on you",
};

const ago = (iso: string) => Date.now() - +new Date(iso);

const ACTION_VERB: Record<string, string> = {
  create_lead: "Logging a new lead", create_leads_bulk: "Uploading a lead batch", update_lead: "Updating a lead",
  screen_lead: "Screening a lead", create_draft: "Writing an outreach draft", submit_draft_batch: "Sending drafts to Letty",
  log_send: "Sending approved outreach", log_reply: "Handing a reply to Quinn", add_do_not_contact: "Blocking a contact",
  add_discovery_note: "Taking discovery notes", quote_deal: "Pricing a deal", create_deal: "Building a deal",
  create_proposal: "Writing a proposal", sign_deal: "Closing a deal", create_scope: "Scoping a project",
  create_project: "Kicking off a project", update_milestone: "Updating milestones", update_deliverable: "Checking deliverables",
  record_payment: "Recording a payment", complete_project: "Signing off a project", record_testimonial: "Collecting a testimonial",
  add_referral: "Logging a referral", start_care_plan: "Starting a care plan", log_care_hours: "Logging care hours",
  add_lesson: "Writing a lesson", raise_escalation: "Raising an escalation", update_escalation: "Handling an escalation",
  record_approval: "Recording an approval", stage_change: "Moving a lead", advance_stage: "Moving a lead",
  set_manual_check: "Quality-checking a lead", hold_lead: "Holding a lead", link_leads: "Linking duplicate leads",
  commit: "Shipping code",
};
export const verb = (action: string) => ACTION_VERB[action] ?? action.replace(/_/g, " ");

export function emptySnapshot(): Snapshot {
  return { agents: [], activity: [], escalations: [], batches: [], leads: [], projects: [], deals: [], care: [], milestones: [] };
}

export function deriveStates(snap: Snapshot, claude: Activity[], withClaude = true): AgentState[] {
  const agents = [...snap.agents.filter((a) => a.active || a.kind === "ai"), ...(withClaude ? [CLAUDE] : [])];
  const all = [...snap.activity, ...claude];
  const openEsc = snap.escalations;
  const leadsBy = (stages: string[]) => snap.leads.filter((l) => stages.includes(l.stage)).length;
  const day = 86400000;

  return agents.map((agent) => {
    const mine = all.filter((a) => a.agent_code === agent.code)
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
    const last = mine[0] ?? null;
    const today = mine.filter((a) => ago(a.created_at) < day).length;
    const week = mine.filter((a) => ago(a.created_at) < 7 * day).length;
    const raised = openEsc.filter((e) => e.raised_by === agent.code);

    let stats: AgentState["stats"] = [];
    switch (agent.code) {
      case "hunter": stats = [
        { label: "New leads (found)", value: leadsBy(["found"]) },
        { label: "Leads logged this week", value: mine.filter((a) => /create_lead/.test(a.action) && ago(a.created_at) < 7 * day).length },
      ]; break;
      case "jordan": stats = [
        { label: "To screen / draft", value: leadsBy(["screened", "draft_ready"]) },
        { label: "Batches awaiting Letty", value: snap.batches.length, warn: snap.batches.length > 0 },
        { label: "Sent, waiting reply", value: leadsBy(["approved", "sent"]) },
      ]; break;
      case "quinn": stats = [
        { label: "In discovery", value: leadsBy(["replied", "discovery"]) },
        { label: "Proposals out", value: leadsBy(["proposal"]) },
      ]; break;
      case "dana": {
        const risk = snap.projects.filter((p) => p.status === "at_risk").length;
        stats = [
          { label: "Projects in flight", value: snap.projects.length },
          { label: "At risk", value: risk, warn: risk > 0 },
          { label: "On care plans", value: leadsBy(["care_plan"]) },
        ]; break;
      }
      case "top_g": stats = [
        { label: "Open escalations", value: openEsc.length, warn: openEsc.length > 0 },
        { label: "With Letty", value: openEsc.filter((e) => e.status === "with_letty").length },
      ]; break;
      case "letty": case "marvin": stats = [
        { label: "Batches to approve", value: snap.batches.length, warn: snap.batches.length > 0 },
        { label: "Escalations for you", value: openEsc.filter((e) => e.status === "with_letty").length },
      ]; break;
      case "claude": stats = [
        { label: "Commits this week", value: week },
      ]; break;
    }
    stats.push({ label: "Actions today", value: today });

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
    const todayIso = new Date().toISOString().slice(0, 10);
    switch (agent.code) {
      case "dana":
        snap.milestones.slice(0, 5).forEach((m) => upNext.push({
          when: m.due_date ? shortDate(m.due_date) : "No date", what: `${m.title} · ${m.project}`,
          warn: m.status === "slipped" || (!!m.due_date && m.due_date < todayIso),
        }));
        snap.care.filter((c) => c.renewal_date).slice(0, 2).forEach((c) => upNext.push({ when: shortDate(c.renewal_date!), what: "Care plan renewal" }));
        break;
      case "jordan":
        snap.batches.forEach((b) => upNext.push({ when: timeAgo(b.submitted_at), what: `Batch #${b.ref} waiting for Letty's approval`, warn: true }));
        if (leadsBy(["screened"])) upNext.push({ when: "Queue", what: `${leadsBy(["screened"])} screened leads to draft` });
        if (leadsBy(["found"])) upNext.push({ when: "Queue", what: `${leadsBy(["found"])} new leads to screen` });
        break;
      case "quinn":
        if (leadsBy(["replied"])) upNext.push({ when: "Queue", what: `${leadsBy(["replied"])} replies to follow up` });
        if (leadsBy(["proposal"])) upNext.push({ when: "Waiting", what: `${leadsBy(["proposal"])} proposals out with clients` });
        break;
      case "top_g": case "letty": case "marvin":
        openEsc.filter((e) => agent.code === "top_g" || e.status === "with_letty")
          .forEach((e) => upNext.push({ when: e.severity, what: `E-${e.ref}: ${e.title}`, warn: e.severity === "high" || e.severity === "urgent" }));
        if (agent.code !== "top_g") snap.batches.forEach((b) => upNext.push({ when: "Approve", what: `Outreach batch #${b.ref} from Jordan`, warn: true }));
        break;
      case "hunter":
        if (leadsBy(["held"])) upNext.push({ when: "On hold", what: `${leadsBy(["held"])} leads waiting on details` });
        break;
    }

    let status: Status;
    let statusText: string;
    const urgent = raised.find((e) => e.severity === "urgent" || e.severity === "high");
    if (agent.kind === "human") {
      const waiting = snap.batches.length + openEsc.filter((e) => e.status === "with_letty").length;
      status = waiting ? "waiting" : last && ago(last.created_at) < 15 * 60000 ? "working" : "idle";
      statusText = waiting ? `${waiting} thing${waiting > 1 ? "s" : ""} waiting for a decision` : last ? verb(last.action) : "Nothing waiting";
    } else if (urgent) {
      status = "blocked"; statusText = `Escalated: ${urgent.title}`;
    } else if (last && ago(last.created_at) < 15 * 60000) {
      status = "working"; statusText = verb(last.action);
    } else if (last && ago(last.created_at) < 6 * 3600000) {
      status = "recent"; statusText = `Last: ${verb(last.action).toLowerCase()}`;
    } else {
      status = "idle"; statusText = last ? `Last seen ${timeAgo(last.created_at)}` : "No activity yet";
    }
    return {
      agent, status, statusText, last, recent: mine.slice(0, 12), today, week, stats,
      onTaskSince, tokensToday: tok(day), tokensWeek: tok(7 * day), hourly, daily, upNext,
    };
  });
}

export function shortDate(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
export function duration(iso: string) {
  const m = Math.max(1, Math.round(ago(iso) / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function timeAgo(iso: string) {
  const s = Math.max(0, Math.round(ago(iso) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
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
    case "submit_draft_batch": return "letty";
    case "log_reply": return "quinn";
    case "sign_deal": return "dana";
    case "raise_escalation": return "top_g";
    case "record_approval": return "jordan";
    case "add_lesson": return "hunter";
    case "update_escalation": return a.agent_code === "top_g" ? "letty" : null;
    default: return null;
  }
}
