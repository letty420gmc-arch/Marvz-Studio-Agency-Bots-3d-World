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

export interface Snapshot {
  agents: Agent[]; activity: Activity[]; escalations: Escalation[];
  batches: Batch[]; leads: Lead[]; projects: Project[];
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
  ?? "letty420gmc-arch/Grok-Bot-s-CRM-,letty420gmc-arch/agent-world").split(",").map((s) => s.trim()).filter(Boolean);

let sb: SupabaseClient | null = null;
export function supabase() {
  if (!liveConfigured) return null;
  sb ??= createClient(URL!, KEY!, { auth: { persistSession: true, autoRefreshToken: true } });
  return sb;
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
  const [agents, activity, escalations, batches, leads, projects] = await Promise.all([
    c.from("agents").select("code,name,kind,title,description,color,active").order("code"),
    c.from("activity_log").select("id,agent_code,action,entity_type,summary,created_at")
      .gte("created_at", since).order("created_at", { ascending: false }).limit(400),
    c.from("escalations").select("id,ref,raised_by,title,severity,status,assigned_to,created_at")
      .in("status", OPEN_ESC).order("created_at", { ascending: false }),
    c.from("approval_batches").select("id,ref,status,submitted_by,submitted_at").eq("status", "pending"),
    c.from("leads").select("id,stage,owner_agent,stage_changed_at").limit(1000),
    c.from("projects").select("id,name,status").in("status", ["planning", "active", "at_risk"]),
  ]);
  for (const r of [agents, activity, escalations, batches, leads, projects]) if (r.error) throw r.error;
  const snap: Snapshot = {
    agents: agents.data as Agent[],
    activity: (activity.data as Activity[]).reverse(),
    escalations: escalations.data as Escalation[],
    batches: batches.data as Batch[],
    leads: leads.data as Lead[],
    projects: projects.data as Project[],
  };
  if (!snap.agents.length) {
    throw new Error("Signed in, but this account is not a squad member, so the CRM shows it nothing.");
  }
  return snap;
}

/** Live inserts into activity_log (the CRM already publishes it to Realtime). */
export function subscribeActivity(onRow: (a: Activity) => void, onState: (s: string) => void) {
  const c = supabase()!;
  const ch = c.channel("agent-world-activity")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" },
      (p) => onRow(p.new as Activity))
    .subscribe((s) => onState(s));
  return () => { c.removeChannel(ch); };
}

/** Bundled sample data from the CRM's demo export, shifted so it always looks current. */
export function loadDemo(): Snapshot {
  const d = demo as unknown as Snapshot & { activity_log: Activity[]; approval_batches: Batch[]; exported_at: string };
  const acts = d.activity_log;
  // Make the newest demo event "a few minutes ago".
  const newest = Math.max(...acts.map((a) => +new Date(a.created_at)));
  const shift = Date.now() - 4 * 60000 - newest;
  const t = (s: string) => new Date(+new Date(s) + shift).toISOString();
  return {
    agents: d.agents,
    activity: acts.map((a) => ({ ...a, created_at: t(a.created_at) })),
    escalations: d.escalations.filter((e) => OPEN_ESC.includes(e.status)).map((e) => ({ ...e, created_at: t(e.created_at) })),
    batches: d.approval_batches.filter((b) => b.status === "pending"),
    leads: d.leads,
    projects: d.projects.filter((p) => ["planning", "active", "at_risk"].includes(p.status)),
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

export function deriveStates(snap: Snapshot, claude: Activity[]): AgentState[] {
  const agents = [...snap.agents.filter((a) => a.active || a.kind === "ai"), CLAUDE];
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
    return { agent, status, statusText, last, recent: mine.slice(0, 12), today, week, stats };
  });
}

export function timeAgo(iso: string) {
  const s = Math.max(0, Math.round(ago(iso) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** Who a piece of work is handed to, so the world can fly a packet between stations. */
export function handoffTarget(a: Activity): string | null {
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
