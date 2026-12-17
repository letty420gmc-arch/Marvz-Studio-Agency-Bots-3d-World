// Rebuilds src/demo.json (signed-out sample data) from Squad CRM's demo export.
// Usage: node scripts/build-demo.mjs ../Grok-Bot-s-CRM-/src/lib/demo/data.json
import { readFileSync, writeFileSync } from "node:fs";

const src = process.argv[2];
if (!src) { console.error("usage: node scripts/build-demo.mjs <crm src/lib/demo/data.json>"); process.exit(1); }
const d = JSON.parse(readFileSync(src, "utf8"));
const pick = (rows, keys) => rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
const projectName = new Map(d.projects.map((p) => [p.id, p.name]));

const out = {
  exported_at: d.exported_at,
  agents: pick(d.agents, ["code", "name", "kind", "title", "description", "color", "active"]).map((a) => ({ ...a, team: ["letty", "marvin"].includes(a.code) ? "owners" : "agency" })),
  activity_log: pick(d.activity_log, ["id", "agent_code", "action", "entity_type", "summary", "created_at", "payload"]),
  escalations: pick(d.escalations, ["id", "ref", "raised_by", "title", "severity", "status", "assigned_to", "created_at"]),
  approval_batches: pick(d.approval_batches, ["id", "ref", "status", "submitted_by", "submitted_at"]),
  leads: pick(d.leads, ["id", "stage", "owner_agent", "stage_changed_at", "created_at", "manual_check"]),
  projects: pick(d.projects, ["id", "name", "status", "slot_month"]),
  deals: pick(d.deals, ["id", "status", "one_off_total_usd", "monthly_total_usd", "signed_at", "created_by", "created_at"]),
  care_subscriptions: pick(d.care_subscriptions, ["id", "monthly_usd", "status", "renewal_date", "included_until"]),
  milestones: d.milestones.map((m) => ({ id: m.id, project_id: m.project_id, project: projectName.get(m.project_id) ?? "", title: m.title, due_date: m.due_date, status: m.status })),
  catalogue_terms: d.catalogue_terms.filter((t) => t.key === "capacity").map((t) => ({ key: t.key, value: t.value })),
};
writeFileSync(new URL("../src/demo.json", import.meta.url), JSON.stringify(out));
console.log(Object.entries(out).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.length : v}`).join("\n"));
