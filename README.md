# Squad World

![Squad World](docs/preview.png)

A live 3D world (Three.js) where Letty watches the Marvz Studio squad work: **Top G, Hunter, Jordan, Quinn and Dana** (the Grokbot agents), **Claude**, and the humans (Letty, Marvin). Each agent is a character at its own station. Its status, what it's doing right now, and its recent work all come from [Squad CRM](https://github.com/letty420gmc-arch/Grok-Bot-s-CRM-).

## What you see

| | |
|---|---|
| **Stations** | The pipeline runs clockwise around Top G's hub: Hunter (radar), Jordan (mailbox), Quinn (meeting table), Dana (build blocks). Letty and Marvin have approval desks at the front. Claude has a lab on its own island. |
| **Status** | The ring under each character shows its status. Green means working (acted in the last 15 min), blue means active in the last 6 h, grey means idle, red means needs help (an open high or urgent escalation), and amber means waiting on you (batches to approve, escalations sent to Letty). A light beam marks anyone who needs attention. |
| **Monitors** | Each desk screen shows the agent's current status and its last six actions. |
| **CEO bar** | Agents working now, AI actions today, open pipeline, signed this month, MRR, win rate, and how many things need your decision. |
| **Deliveries** | When work changes hands (a new lead, a reply, a signed deal, an escalation, a batch for approval), the agent picks up a glowing crate, walks it to the next station and hands it over. |
| **Per-agent detail** | How long the agent has been on its current run of work, results for its role, its last 7 days of activity, **when it works** (a 24-hour heatmap from the last 2 weeks with its busiest window), **up next** (Dana's milestones and renewals, Jordan's batches and queues, Top G's escalations, Letty's approvals) and recent work. |
| **Tokens** | The CRM doesn't record token use today, and the activity log is written by the CRM's own functions, so this needs a small CRM change: have the RPCs store `tokens` (or `usage.total_tokens`, or `usage.input_tokens` + `usage.output_tokens`) in `activity_log.payload`. The world already adds those up per agent for today and this week. Until then the panel says "not reported yet" rather than guessing. |
| **Live events** | When an agent writes to the CRM, its character hops and a speech bubble says what it did. Hand-offs fly a glowing packet to the next station: a new lead goes to Jordan, a reply to Quinn, a signed deal to Dana, an escalation to Top G, and a batch to Letty. |
| **Panels** | The squad roster is on the left. Click a card or a character to fly to it and open its detail panel, with stats, recent work and an "Open in CRM" link. The live feed runs along the bottom. On a phone the roster becomes a strip and the detail panel opens as a bottom sheet. |

## Where the data comes from

* **Grokbot agents and humans:** Squad CRM's Supabase project. The world reads `agents`, `activity_log`, `escalations`, `approval_batches`, `leads` and `projects`. It **streams new `activity_log` rows over Supabase Realtime** (the CRM already publishes that table) and refreshes the rest every minute.
* **Security:** the world uses only the public anon key. Letty **signs in with her CRM email and password**, so Row Level Security applies exactly as it does in the CRM. The world only reads; it never writes. A signed-out visitor sees bundled sample data (the CRM's own demo export), clearly labelled **DEMO**.
* **Claude** is not a CRM agent. Its activity is the commits it ships to the repos in `VITE_CLAUDE_REPOS` (every Claude commit carries a `Co-Authored-By: Claude` line), read from GitHub's public API across all branches.

## Offices (one world per team)

Click the office name in the top-left corner to switch offices or add one with **+ New office for another team**.

- Each office keeps its own CRM sign-in in this browser. It only shows what that account can see, so two teams never mix.
- Each office has its own sky colour, so you always know whose team you are watching.
- The main office (Marvz Studio) shows sample data until you sign in, and it is the only office where Claude appears.
- A team on a different CRM (another Supabase project) can be added for everyone with `VITE_OFFICES`, a JSON list such as `[{"id":"team2","name":"Team 2","url":"https://….supabase.co","key":"<anon key>"}]`.
- Offices you add in the app use the same CRM with another account. Until the CRM itself separates teams, what each office shows is whatever that account is allowed to read.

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

The service role key is never used.
