import { esc } from "./world";
import {
  type AgentState, type Snapshot,
  GIG_STAGES, STAGES, capacity, crmLink, dealStats, gigStats, isForOwner, isSlipping, mrr, pct, shortDate, timeAgo, usd,
} from "./data";

/**
 * The CRM view: the same numbers as Squad CRM's Overview page (agency) or Gigs page
 * (gigs), computed with the CRM's own formulas. Every tile and row links to the CRM
 * page it comes from; agent rows fly the camera to that agent.
 */
const DAY = 86400000;

function daily(isoDates: (string | null | undefined)[], days: number) {
  const now = Date.now();
  const out = new Array(days).fill(0);
  for (const d of isoDates) {
    if (!d) continue;
    const ago = Math.floor((now - new Date(d).getTime()) / DAY);
    if (ago >= 0 && ago < days) out[days - 1 - ago]++;
  }
  return out;
}

function spark(xs: number[], color = "var(--accent)") {
  const max = Math.max(1, ...xs);
  const pts = xs.map((v, i) => `${(i / Math.max(1, xs.length - 1)) * 100},${28 - (v / max) * 26}`).join(" ");
  return `<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

const a = (path: string, inner: string, cls = "") => {
  const href = crmLink(path);
  return href ? `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="${cls}">${inner}</div>`;
};
const tile = (label: string, value: string, hint: string, path: string, extra = "", warn = false) =>
  a(path, `<small>${esc(label)}</small><b>${esc(value)}</b><span>${esc(hint)}</span>${extra}`, `tile${warn ? " warn" : ""}`);

function funnel(rows: { key: string; label: string; n: number; path: string }[]) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return `<ul class="funnel">${rows.map((r) => `<li>${a(r.path,
    `<span>${esc(r.label)}</span><i style="width:${(r.n / max) * 100}%"></i><b>${r.n}</b>`)}</li>`).join("")}</ul>`;
}

function workload(states: AgentState[], snap: Snapshot) {
  const ai = states.filter((s) => s.agent.kind === "ai" && s.agent.code !== "claude");
  return `<ul class="workload">${ai.map((s) => {
    const mine = snap.activity.filter((x) => x.agent_code === s.agent.code).map((x) => x.created_at);
    const owned = snap.team === "agency"
      ? snap.leads.filter((l) => l.owner_agent === s.agent.code && !["lost", "do_not_contact", "care_plan", "delivered"].includes(l.stage)).length
      : null;
    return `<li><button data-agent="${esc(s.agent.code)}" style="--c:${s.agent.color}">
      <span class="avatar">${esc(s.agent.name.slice(0, 1))}</span>
      <span class="who"><b>${esc(s.agent.name)}</b><small>${esc(s.last ? `${s.last.summary} · ${timeAgo(s.last.created_at)}` : "No activity yet")}</small></span>
      ${spark(daily(mine, 14), s.agent.color)}
      <span class="num"><b>${s.week}</b><small>this week</small></span>
      ${owned === null ? "" : `<span class="num"><b>${owned}</b><small>leads</small></span>`}
    </button></li>`;
  }).join("")}</ul>`;
}

type Item = { path: string; tone: "red" | "amber" | "violet" | "blue"; title: string; detail: string };
const inbox = (items: Item[], empty: string) => items.length
  ? `<ul class="inbox">${items.map((i) => `<li class="${i.tone}">${a(i.path, `<b>${esc(i.title)}</b><small>${esc(i.detail)}</small>`)}</li>`).join("")}</ul>`
  : `<p class="muted">${esc(empty)}</p>`;

export function statsHtml(snap: Snapshot, states: AgentState[], officeName: string) {
  const crm = crmLink("") ? `<a class="crm" href="${esc(crmLink(snap.team === "gigs" ? "/gigs" : "/"))}" target="_blank" rel="noopener">Open in CRM ↗</a>` : "";
  const head = (title: string, sub: string) => `<header><div><small>${esc(officeName)} · same numbers as the CRM</small><h2>${esc(title)}</h2><p>${esc(sub)}</p></div>${crm}<button class="x" aria-label="Close stats">✕</button></header>`;
  const throughput = daily(snap.activity.map((x) => x.created_at), 14);
  const sum14 = throughput.reduce((x, y) => x + y, 0);

  if (snap.team === "gigs") {
    const g = gigStats(snap.gigs);
    const items: Item[] = g.by("proposal_ready").map((x) => ({
      path: "/gigs", tone: "amber", title: `GIG-${x.ref} · ${x.title}`,
      detail: `Proposal waiting for Marvin${x.fit_score != null ? ` · fit ${x.fit_score}` : ""} · ${x.platform}`,
    }));
    g.by("approved").forEach((x) => items.push({ path: "/gigs", tone: "blue", title: `GIG-${x.ref} · ${x.title}`, detail: "Approved: Bidder can apply" }));
    return `${head("Gig pipeline", "Scout finds jobs → Qualifier scores fit → Bidder writes the proposal → Marvin approves → Bidder applies")}
      <div class="tiles">
        ${tile("Open gigs", String(g.open), `${g.total} total`, "/gigs")}
        ${tile("Awaiting Marvin", String(g.awaiting), "proposals to approve", "/gigs", "", g.awaiting > 0)}
        ${tile("Applied", String(g.applied), "applied, interviewing or decided", "/gigs")}
        ${tile("Won", String(g.won), g.winRate != null ? `${pct(g.winRate)} win rate · ${usd(g.wonValue)}` : "no decisions yet", "/gigs")}
        ${tile("Team throughput", String(sum14), "agent actions · 14 days", "/gigs", spark(throughput))}
      </div>
      <div class="cols">
        <section><h3>Needs a human</h3>${inbox(items, "Nothing is waiting on Marvin.")}</section>
        <section><h3>Board</h3>${funnel(GIG_STAGES.map((s) => ({ key: s.key, label: s.label, n: g.by(s.key).length, path: "/gigs" })))}
          <p class="muted">${g.by("lost").length} lost · ${g.by("passed").length} passed</p></section>
      </div>
      <section><h3>Gig agents</h3>${workload(states, snap)}</section>`;
  }

  const m = mrr(snap.care);
  const ds = dealStats(snap.deals);
  const cap = capacity(snap.projects, snap.capacityLimit);
  const leadTrend = daily(snap.leads.map((l) => l.created_at), 14);
  const today = new Date().toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
  const live = snap.leads.filter((l) => !["lost", "do_not_contact"].includes(l.stage));
  const awaitingCheck = live.filter((l) => (l.manual_check ?? "PENDING") === "PENDING" && l.stage !== "held").length;
  const items: Item[] = [
    ...snap.escalations.slice().sort((x, y) => Number(isForOwner(y)) - Number(isForOwner(x))).map((e): Item => ({
      path: "/escalations", tone: isForOwner(e) ? "red" : "amber", title: e.title,
      detail: `E-${e.ref} · ${isForOwner(e) ? "for Marvin" : e.status.replace(/_/g, " ")} · ${e.severity} · raised by ${e.raised_by} ${timeAgo(e.created_at)}`,
    })),
    ...snap.batches.map((b): Item => ({ path: "/approvals", tone: "amber", title: `Outreach batch #${b.ref} awaits approval`, detail: `Submitted by Jordan ${timeAgo(b.submitted_at)}` })),
    ...(awaitingCheck ? [{ path: "/pipeline?quality=check_pending&view=table", tone: "violet" as const, title: `${awaitingCheck} lead${awaitingCheck > 1 ? "s" : ""} waiting for Marvin's manual check`, detail: "Drafting and stage moves stay blocked until they pass" }] : []),
    ...snap.milestones.filter(isSlipping).map((ms): Item => ({
      path: ms.project_id ? `/projects/${ms.project_id}` : "/projects", tone: "red", title: `${ms.project} · ${ms.title}`,
      detail: `${ms.status === "slipped" ? "Slipped" : "Overdue"} · due ${ms.due_date ? shortDate(ms.due_date) : "–"}`,
    })),
    ...snap.care.filter((s) => s.renewal_date && s.renewal_date >= today && s.renewal_date <= in30).map((s): Item => ({
      path: "/care", tone: "blue", title: `Care plan renews ${shortDate(s.renewal_date!)}`, detail: `${usd(Number(s.monthly_usd))}/mo`,
    })),
  ];
  const stages = STAGES.map((s) => ({ key: s.key, label: s.label, n: snap.leads.filter((l) => l.stage === s.key).length, path: `/pipeline?stage=${s.key}` }));
  const lost = snap.leads.filter((l) => l.stage === "lost" || l.stage === "do_not_contact").length;
  return `${head("Overview", `${stages.reduce((x, s) => x + s.n, 0)} leads in the pipeline · ${items.length} item${items.length === 1 ? "" : "s"} need a human`)}
    <div class="tiles">
      ${tile("MRR · care plans", usd(m.billing), m.committed > m.billing ? `${usd(m.committed)} committed` : "billing now", "/revenue")}
      ${tile("Open pipeline", usd(ds.pipelineValue), `${ds.open} open deals`, "/deals", spark(leadTrend))}
      ${tile("Win rate", pct(ds.winRate), `${ds.won} won · ${ds.lost} lost`, "/revenue")}
      ${tile("Squad throughput", String(sum14), "agent actions · 14 days", "/activity", spark(throughput))}
      ${tile("Capacity", `${cap.used}/${cap.limit}`, cap.remaining ? `${cap.remaining} slot${cap.remaining > 1 ? "s" : ""} left this month` : "Fully booked this month", "/projects",
        `<div class="meter"><i style="width:${Math.min(100, (cap.used / Math.max(1, cap.limit)) * 100)}%"></i></div>`, cap.remaining === 0)}
    </div>
    <div class="cols">
      <section><h3>Needs a human</h3>${inbox(items, "Nothing needs a human right now.")}</section>
      <section><h3>Pipeline</h3>${funnel(stages)}<p class="muted">${lost} lost or do-not-contact · signed this month ${usd(ds.signedThisMonth)}${ds.avgDeal ? ` · average deal ${usd(ds.avgDeal)}` : ""}</p></section>
    </div>
    <section><h3>The squad</h3>${workload(states, snap)}</section>`;
}
