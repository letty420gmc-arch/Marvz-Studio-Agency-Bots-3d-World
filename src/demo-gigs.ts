import type { Activity, Agent, Gig } from "./data";

/**
 * Sample data for the Gigs office when nobody is signed in. The CRM's demo export
 * has no gigs yet, so this is a small hand-made set shaped like the real tables
 * (agents with team = 'gigs', gigs, gig activity). Times are relative to now.
 */
export const GIG_AGENTS: Agent[] = [
  { code: "gig_lead", name: "Gig Lead", kind: "ai", title: "Gigs coordinator", description: "Runs the gigs team: daily plan, priorities, hand-offs, reports to the owners.", color: "#e879f9", active: true, team: "gigs" },
  { code: "gig_scout", name: "Scout", kind: "ai", title: "Gig finder", description: "Scrapes job boards and marketplaces for web design, AI automation and AI services work and records each gig.", color: "#22d3ee", active: true, team: "gigs" },
  { code: "gig_qualifier", name: "Qualifier", kind: "ai", title: "Gig qualifier", description: "Checks each gig (budget, client, fit, competition), scores it, and passes or drops it.", color: "#a3e635", active: true, team: "gigs" },
  { code: "gig_bidder", name: "Bidder", kind: "ai", title: "Proposals", description: "Writes the proposal and bid for qualified gigs, applies once Marvin approves, tracks interviews and outcomes.", color: "#fbbf24", active: true, team: "gigs" },
];

type Seed = [title: string, platform: string, category: Gig["category"], stage: Gig["stage"], hoursAgo: number, fit: number | null, min: number | null, max: number | null, won?: number];
const SEEDS: Seed[] = [
  ["Webflow redesign for a dental clinic", "upwork", "web_design", "found", 1, null, 1500, 3000],
  ["Shopify speed + theme cleanup", "upwork", "web_design", "found", 3, null, 600, 900],
  ["Zapier + GPT lead routing for a law firm", "upwork", "ai_automation", "qualified", 6, 82, 800, 1500],
  ["WhatsApp booking bot for a salon chain", "freelancer", "ai_services", "qualified", 9, 74, 1200, 2000],
  ["Voice agent for a gym's front desk", "fiverr", "ai_services", "proposal_ready", 14, 88, 2000, 3500],
  ["Landing page for a SaaS beta", "contra", "web_design", "proposal_ready", 20, 79, 900, 1400],
  ["Make.com invoice automation", "upwork", "ai_automation", "approved", 26, 81, 700, 1100],
  ["Next.js marketing site rebuild", "upwork", "web_design", "applied", 40, 77, 3000, 5000],
  ["Customer-support RAG assistant", "toptal", "ai_services", "interviewing", 60, 90, 4000, 7000],
  ["Restaurant site + online menu", "upwork", "web_design", "won", 96, 85, 1200, 1800, 1500],
  ["Airtable CRM automations", "upwork", "ai_automation", "lost", 120, 70, 500, 800],
  ["Logo-only job (not our work)", "fiverr", "other", "passed", 30, 22, 50, 100],
];

export function demoGigs(): { agents: Agent[]; gigs: Gig[]; activity: Activity[] } {
  const now = Date.now();
  const at = (h: number) => new Date(now - h * 3600000).toISOString();
  const gigs: Gig[] = SEEDS.map(([title, platform, category, stage, h, fit, min, max, won], i) => ({
    id: `demo-gig-${i + 1}`, ref: i + 1, title, platform, category, stage, fit_score: fit,
    budget_min: min, budget_max: max, currency: "USD", won_amount: won ?? null,
    created_at: at(h + 2), stage_changed_at: at(h),
  }));
  const activity: Activity[] = [];
  let id = 1;
  const log = (agent: string, action: string, summary: string, h: number) =>
    activity.push({ id: `demo-ga-${id++}`, agent_code: agent, action, entity_type: "gig", summary, created_at: at(h) });
  gigs.forEach((g) => {
    const h = (now - +new Date(g.stage_changed_at)) / 3600000;
    log("gig_scout", "create_gig", `GIG-${g.ref} found on ${g.platform}: ${g.title}`, h + 2);
    if (g.stage === "passed") { log("gig_qualifier", "gig_passed", `GIG-${g.ref} passed: not a fit (score ${g.fit_score})`, h); return; }
    if (g.stage === "found") return;
    log("gig_qualifier", "gig_qualified", `GIG-${g.ref} qualified, fit ${g.fit_score}`, h + 1.5);
    if (g.stage === "qualified") return;
    log("gig_bidder", "gig_proposal_ready", `GIG-${g.ref} proposal ready for Marvin`, h + 1);
    if (g.stage === "proposal_ready") return;
    log("marvin", "gig_approved", `GIG-${g.ref} proposal approved`, h + 0.6);
    if (g.stage === "approved") return;
    log("gig_bidder", "gig_applied", `GIG-${g.ref} applied`, h + 0.3);
    if (g.stage === "applied") return;
    log("gig_bidder", `gig_${g.stage}`, `GIG-${g.ref} ${g.stage}`, h);
  });
  [0.2, 5, 11, 23, 47].forEach((h) => log("gig_lead", "post_message", "Daily plan posted to #gig-general", h));
  return { agents: GIG_AGENTS, gigs, activity: activity.sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at)) };
}
