# Squad World

![Squad World](docs/preview.png)

A live 3D world (Three.js) where Letty watches the Marvz Studio squad work: **Top G, Hunter, Jordan, Quinn and Dana** (the Grokbot agents), **Claude**, and the humans (Letty, Marvin). Each agent is a character at its own station. Its status, what it's doing right now, and its recent work all come from [Squad CRM](https://github.com/letty420gmc-arch/Grok-Bot-s-CRM-).

## What you see

| | |
|---|---|
| **Stations** | The pipeline runs clockwise around Top G's hub: Hunter (satellite dish), Jordan (mailbox), Quinn (meeting table), Dana (crates). Marvin (the sole approver) and Letty have desks at the front. Claude has a server rack by the east garden. |
| **Roaming** | Free agents (idle, or done with their last job) walk around the plaza: they sit on benches and at the chess tables, get coffee, look at the cathedral, visit each other and talk. They go back to their desk when there is work, and stay there while they need help or a decision. Paths go around furniture, trees and other people (`src/nav.ts`). |
| **Status** | The ring under each character shows its status. Green means working (acted in the last 15 min), blue means active in the last 6 h, grey means idle, red means needs help (an open high or urgent escalation), and amber means waiting on Marvin (batches, gig proposals and escalations for him to decide). A glowing name tag marks anyone who needs attention. |
| **Monitors** | Each desk screen shows the agent's current status and its last six actions. |
| **CEO bar** | Agents working now, AI actions today, open pipeline, signed this month, MRR, win rate, and how many things need your decision. |
| **Deliveries** | When work changes hands (a new lead, a reply, a signed deal, an escalation, a batch for approval), the agent picks up a parcel, walks it to the next station and hands it over. |
| **Per-agent detail** | How long the agent has been on its current run of work, results for its role, its last 7 days of activity, **when it works** (a 24-hour heatmap from the last 2 weeks with its busiest window), **up next** (Dana's milestones and renewals, Jordan's batches and queues, Top G's escalations, Marvin's approvals, the gig queues) and recent work. |
| **Tokens** | The CRM doesn't record token use today, and the activity log is written by the CRM's own functions, so this needs a small CRM change: have the RPCs store `tokens` (or `usage.total_tokens`, or `usage.input_tokens` + `usage.output_tokens`) in `activity_log.payload`. The world already adds those up per agent for today and this week. Until then the panel says "not reported yet" rather than guessing. |
| **Live events** | When an agent writes to the CRM, its character waves and a speech bubble says what it did. Hand-offs are carried to the next station: a new lead goes to Jordan, a reply to Quinn, a signed deal to Dana, an escalation to Top G, and a batch to Marvin. In the Job Hunting Office a new gig goes to the Qualifier, a qualified gig to the Bidder, a proposal to Marvin, and an approval back to the Bidder. |
| **Panels** | The squad roster is on the left. Click a card or a character to fly to it and open its detail panel, with stats, recent work and an "Open in CRM" link. The live feed runs along the bottom. On a phone the roster becomes a strip and the detail panel opens as a bottom sheet. |

## Where the data comes from

* **Grokbot agents and humans:** Squad CRM's Supabase project. The world reads `agents`, `activity_log`, `escalations`, `approval_batches`, `leads` and `projects`. It **streams new `activity_log` rows over Supabase Realtime** (the CRM already publishes that table) and refreshes the rest every minute.
* **Security:** the world uses only the public anon key. Letty **signs in with her CRM email and password**, so Row Level Security applies exactly as it does in the CRM. The world changes nothing in the CRM except the prompts an owner sends (through the CRM's own `ask_agent` function). A signed-out visitor sees bundled sample data, clearly labelled **DEMO**.
* **Claude** is not a CRM agent. Its activity is the commits it ships to the repos in `VITE_CLAUDE_REPOS` (every Claude commit carries a `Co-Authored-By: Claude` line), read from GitHub's public API across all branches.

## Offices (one world per team)

Squad CRM keeps its teams apart in the database (`agents.team` and Row Level Security), and the world follows it. Click the office name in the top-left corner to switch:

- **Marvz Studio**: the agency squad (Top G, Hunter, Jordan, Quinn, Dana), Claude, Marvin and Letty. Same numbers as the CRM's **Agency** workspace.
- **Job Hunting Office**: the gigs team (Gig Lead, Scout, Qualifier, Bidder) with Marvin and Letty. Same numbers as the CRM's **Gigs** workspace. The gig agents use the same stations as their agency counterparts (hub, radar, meeting table, mailbox).

One sign-in opens both offices, and each shows only what that account may read: Letty and Marvin see both teams, a team's own agents see only their team, and the CRM refuses everything else. Each office has its own time of day. Signed out, each office shows clearly labelled **DEMO** data (the agency's comes from the CRM's demo export; the gigs sample is a small hand-made set in `src/demo-gigs.ts`).

A team on a different CRM (another Supabase project) can be added with `VITE_OFFICES`, a JSON list such as `[{"id":"team2","name":"Team 2","team":"agency","url":"https://….supabase.co","key":"<anon key>","crm":"https://team2-crm.vercel.app"}]`. Those offices keep their own sign-in.

## Prompting an agent

Click an agent and write in the box at the bottom of its panel. It stops, faces you, thinks, and says the start of its answer; the whole answer is in the **Chat** tab. Conversations are the same ones as on the CRM's **Ask** page, so you can start here and continue there.

- **Answer with** picks one of your AI connections (an API key, or your Claude or ChatGPT plan through the plan bridge) or team chat, where the agent answers in front of the whole team. **Connect AI** opens the CRM's Connections page, where keys and plans are added. The world never sees a key.
- Only the two owners can prompt agents; the database enforces it. Everyone else sees the panel without the box.
- It needs the CRM's `ask_agents` migration and the `squad-ai` Edge Function (see the CRM's README). Until those are live, the Chat tab says so.

- **Ask / Give a job** switches between a question and a job. A job is stored with `Job:` in front, so it reads the same on the CRM's Ask page and in team chat. With an API key the agent does its part of the work in the CRM (adds leads, writes drafts, makes quotes) and the answer lists what was done; it can't approve or send anything. A plan connection only writes the work out. The team chat route posts it there and shows the agent's reply (needs an API key marked **answers team chat** in the CRM).

## Walking the plaza yourself

**Walk the plaza** puts you in the square as your own character (signed out: Letty). You can go anywhere on the square, through the gardens, onto the streets around it and up the cathedral steps. Trees, hedges, benches, cars and people are solid.

- **Computer:** WASD or arrows to walk, Shift to run, drag to look around, wheel to zoom. Click the ground to walk there. **Phone:** thumb stick (all the way out to run), drag to look, pinch to zoom, tap the ground to walk there.
- Click someone, or their name in the row at the top, and you walk over to them. They stop and turn to you.
- Next to someone a card shows what they are on: their status, their latest work, or the job you gave them. **E** (or the button) opens the conversation.
- Deliveries for you are brought to wherever you are. **Escape** or **Stop walking** goes back to watching from above. `?view=walk` starts on foot.

The controls are in `src/roam.ts`; movement and the camera behind you are in `src/world.ts`; what is solid is recorded in `src/nav.ts`.

## CRM view (the CRM's numbers in the world)

**CRM view** in the top bar (or a click on any number in it) opens the team's CRM dashboard over the plaza, computed with the CRM's own formulas (`src/lib/metrics.ts` in the CRM, mirrored in `src/data.ts`):

- **Marvz Studio:** MRR (billing now and committed), open pipeline, win rate, squad throughput over 14 days, capacity this month, the "needs a human" queue (escalations, batches for Marvin, leads waiting for the manual check, slipping milestones, renewals), the stage funnel, and each agent's workload.
- **Job Hunting Office:** open gigs, proposals awaiting Marvin, applied, won (with win rate and value), team throughput, the gig board by stage, and each gig agent's workload.

Every tile and row opens the matching CRM page; an agent row flies the camera to that agent.

## Links between the CRM and the world

- The CRM has **3D World** in its sidebar, **Watch in 3D** in its top bar, and buttons on its Overview, Activity and Gigs pages. They open the matching office, agent or CRM view.
- The world's address carries what you are looking at, so any view can be shared or opened from the CRM: `?office=agency|gigs`, `&agent=<code>`, `&view=stats` or `&view=walk`.
- In the world, each agent's panel has **Open … in CRM** (the agency activity log, or the Gigs page for the gigs team), and the CRM view links every number back.

## The 3D plaza

Plaza 24 de Septiembre in Santa Cruz de la Sierra, Bolivia, with its cathedral, statue, gardens and arcades.

- `src/plaza/`: the square, one builder per part (cathedral, buildings, ground, furniture, flora). `layout.ts` says where everything stands.
- `src/scenery.ts`: puts the plaza together; sky, sun and models. Sky and clouds are computed once per time of day, and all reflections come from that sky.
- `src/shadows.ts`: draws the plaza's shadows once and refreshes only those of the characters.
- `src/paint.ts`: many plain-coloured parts in one draw call (stations, characters).
- `src/robot.ts`: the characters, built from code with real joints. The legs follow the distance walked, so feet don't slide.
- `src/nav.ts`: finding a way around.
- `src/world.ts`: stations, behaviour, camera.

Detail adapts to the device: phones get `medium`, a computer without a graphics card gets `low`, and any device that can't keep up lowers its resolution by itself, and raises it again when it can. `?quality=high|medium|low` forces one. `node dev/perf.cjs <url>` measures what a frame costs.

Models and textures in `public/world` (1.6 MB) are made by `scripts/assets/build.sh`, which downloads the originals and shrinks them: [Poly Haven](https://polyhaven.com), CC0. The script still makes some files the plaza no longer uses (trees, bench, lamp, boulder, sand, water). Everything else is built in code.

## Run locally

```bash
npm install
cp .env.example .env.local   # optional: without it you get demo mode
npm run dev
```

## Phones on their side

Held sideways, a phone gets a wide layout with the plaza filling the screen. **Sideways** turns it on phones whose rotation is locked too: Android turns the real screen, iPhones get the page drawn a quarter turn (`src/turn.ts`), which goes upright by itself while you type.

## Languages

English and Spanish. The EN/ES button and the sign-in window switch it; the first visit follows the browser, and links from the CRM pass `?lang=`. The English text is the key: wrap new texts in `t("…")` and add the Spanish to `src/es.ts` (a test checks that none is missing). Agents' own words, activity summaries and sample data stay as written.

## Deploy (Vercel)

Import the repo in Vercel (Vite is detected automatically) and set:

```
VITE_SUPABASE_URL=https://tgwrpjozgnmwoaypxzsk.supabase.co
VITE_SUPABASE_ANON_KEY=<the CRM's anon key: same value as NEXT_PUBLIC_SUPABASE_ANON_KEY>
VITE_CRM_URL=https://squad-crm.marvz-studio.workers.dev
VITE_CLAUDE_REPOS=letty420gmc-arch/Grok-Bot-s-CRM-,letty420gmc-arch/Marvz-Studio-Agency-Bots-3d-World
```

The CRM links here through `NEXT_PUBLIC_WORLD_URL` (default `https://squad-world.marvz-studio.workers.dev`).

## Tests

```bash
npm run build
npm run test:e2e      # Playwright: both offices, the CRM view, deep links, live mode and prompting against a mocked CRM, roaming, phone layout
```

`npm run build-demo -- <path to the CRM's src/lib/demo/data.json>` refreshes the bundled sample data from the CRM's demo export.

The service role key is never used.
