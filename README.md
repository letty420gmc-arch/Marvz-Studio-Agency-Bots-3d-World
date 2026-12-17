# Squad World

![Squad World](docs/preview.png)

A live 3D world (Three.js) where Letty watches the Marvz Studio squad work: **Top G, Hunter, Jordan, Quinn and Dana** (the Grokbot agents), **Claude**, and the humans (Letty, Marvin). Each agent is a character at its own station. Its status, what it's doing right now, and its recent work all come from [Squad CRM](https://github.com/letty420gmc-arch/Grok-Bot-s-CRM-).

## What you see

| | |
|---|---|
| **Stations** | The pipeline runs clockwise around Top G's hub: Hunter (radar), Jordan (mailbox), Quinn (meeting table), Dana (build blocks). Marvin (the sole approver) and Letty have desks at the front. Claude has a lab on its own island. |
| **Status** | The ring under each character shows its status. Green means working (acted in the last 15 min), blue means active in the last 6 h, grey means idle, red means needs help (an open high or urgent escalation), and amber means waiting on Marvin (batches, gig proposals and escalations for him to decide). A light beam marks anyone who needs attention. |
| **Monitors** | Each desk screen shows the agent's current status and its last six actions. |
| **CEO bar** | Agents working now, AI actions today, open pipeline, signed this month, MRR, win rate, and how many things need your decision. |
| **Deliveries** | When work changes hands (a new lead, a reply, a signed deal, an escalation, a batch for approval), the agent picks up a glowing crate, walks it to the next station and hands it over. |
| **Per-agent detail** | How long the agent has been on its current run of work, results for its role, its last 7 days of activity, **when it works** (a 24-hour heatmap from the last 2 weeks with its busiest window), **up next** (Dana's milestones and renewals, Jordan's batches and queues, Top G's escalations, Marvin's approvals, the gig queues) and recent work. |
| **Tokens** | The CRM doesn't record token use today, and the activity log is written by the CRM's own functions, so this needs a small CRM change: have the RPCs store `tokens` (or `usage.total_tokens`, or `usage.input_tokens` + `usage.output_tokens`) in `activity_log.payload`. The world already adds those up per agent for today and this week. Until then the panel says "not reported yet" rather than guessing. |
| **Live events** | When an agent writes to the CRM, its character hops and a speech bubble says what it did. Hand-offs fly a glowing packet to the next station: a new lead goes to Jordan, a reply to Quinn, a signed deal to Dana, an escalation to Top G, and a batch to Marvin. In the Job Hunting Office a new gig goes to the Qualifier, a qualified gig to the Bidder, a proposal to Marvin, and an approval back to the Bidder. |
| **Panels** | The squad roster is on the left. Click a card or a character to fly to it and open its detail panel, with stats, recent work and an "Open in CRM" link. The live feed runs along the bottom. On a phone the roster becomes a strip and the detail panel opens as a bottom sheet. |

## Where the data comes from

* **Grokbot agents and humans:** Squad CRM's Supabase project. The world reads `agents`, `activity_log`, `escalations`, `approval_batches`, `leads` and `projects`. It **streams new `activity_log` rows over Supabase Realtime** (the CRM already publishes that table) and refreshes the rest every minute.
* **Security:** the world uses only the public anon key. Letty **signs in with her CRM email and password**, so Row Level Security applies exactly as it does in the CRM. The world only reads; it never writes. A signed-out visitor sees bundled sample data, clearly labelled **DEMO**.
* **Claude** is not a CRM agent. Its activity is the commits it ships to the repos in `VITE_CLAUDE_REPOS` (every Claude commit carries a `Co-Authored-By: Claude` line), read from GitHub's public API across all branches.

## Offices (one world per team)

Squad CRM keeps its teams apart in the database (`agents.team` and Row Level Security), and the world follows it. Click the office name in the top-left corner to switch:

- **Marvz Studio**: the agency squad (Top G, Hunter, Jordan, Quinn, Dana), Claude, Marvin and Letty. Same numbers as the CRM's **Agency** workspace.
- **Job Hunting Office**: the gigs team (Gig Lead, Scout, Qualifier, Bidder) with Marvin and Letty. Same numbers as the CRM's **Gigs** workspace. The gig agents use the same stations as their agency counterparts (hub, radar, meeting table, mailbox).

One sign-in opens both offices, and each shows only what that account may read: Letty and Marvin see both teams, a team's own agents see only their team, and the CRM refuses everything else. Each office has its own sky colour. Signed out, each office shows clearly labelled **DEMO** data (the agency's comes from the CRM's demo export; the gigs sample is a small hand-made set in `src/demo-gigs.ts`).

A team on a different CRM (another Supabase project) can be added with `VITE_OFFICES`, a JSON list such as `[{"id":"team2","name":"Team 2","team":"agency","url":"https://….supabase.co","key":"<anon key>","crm":"https://team2-crm.vercel.app"}]`. Those offices keep their own sign-in.

## CRM view (the CRM's numbers in the world)

**CRM view** in the top bar (or a click on any number in it) opens the team's CRM dashboard over the island, computed with the CRM's own formulas (`src/lib/metrics.ts` in the CRM, mirrored in `src/data.ts`):

- **Marvz Studio:** MRR (billing now and committed), open pipeline, win rate, squad throughput over 14 days, capacity this month, the "needs a human" queue (escalations, batches for Marvin, leads waiting for the manual check, slipping milestones, renewals), the stage funnel, and each agent's workload.
- **Job Hunting Office:** open gigs, proposals awaiting Marvin, applied, won (with win rate and value), team throughput, the gig board by stage, and each gig agent's workload.

Every tile and row opens the matching CRM page; an agent row flies the camera to that agent.

## Links between the CRM and the world

- The CRM has **3D World** in its sidebar, **Watch in 3D** in its top bar, and buttons on its Overview, Activity and Gigs pages. They open the matching office, agent or CRM view.
- The world's address carries what you are looking at, so any view can be shared or opened from the CRM: `?office=agency|gigs`, `&agent=<code>`, `&view=stats`.
- In the world, each agent's panel has **Open … in CRM** (the agency activity log, or the Gigs page for the gigs team), and the CRM view links every number back.

## 3D assets (Blender)

The floating island, robot, trees and rocks are modelled in Blender from code: `blender/build_assets.py`. Materials are named (Shell, Accent, Visor, …) so the app can recolour each robot. To regenerate `public/models/*.glb` (free; no Blender install needed):

```bash
python3 -m venv .bl && .bl/bin/pip install bpy
.bl/bin/python blender/build_assets.py public/models
```

Rendering: ACES tone mapping, soft shadows, studio reflections (RoomEnvironment), multisampled bloom, a gradient night sky, drifting clouds, floating rocks and swaying trees.

## Run locally

```bash
npm install
cp .env.example .env.local   # optional: without it you get demo mode
npm run dev
```

## Deploy (Vercel)

Import the repo in Vercel (Vite is detected automatically) and set:

```
VITE_SUPABASE_URL=https://tgwrpjozgnmwoaypxzsk.supabase.co
VITE_SUPABASE_ANON_KEY=<the CRM's anon key: same value as NEXT_PUBLIC_SUPABASE_ANON_KEY>
VITE_CRM_URL=https://squad-crm-gray.vercel.app
VITE_CLAUDE_REPOS=letty420gmc-arch/Grok-Bot-s-CRM-,letty420gmc-arch/Marvz-Studio-Agency-Bots-3d-World
```

The CRM links here through `NEXT_PUBLIC_WORLD_URL` (default `https://squad-world.vercel.app`).

## Tests

```bash
npm run build
npm run test:e2e      # Playwright: both offices, the CRM view, deep links, live mode against a mocked CRM, phone layout
```

`npm run build-demo -- <path to the CRM's src/lib/demo/data.json>` refreshes the bundled sample data from the CRM's demo export.

The service role key is never used.
