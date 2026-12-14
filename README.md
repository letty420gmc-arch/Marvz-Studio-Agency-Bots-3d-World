# Squad World

![Squad World](docs/preview.png)

A live 3D world (Three.js) where Letty watches the Marvz Studio squad work: **Top G, Hunter, Jordan, Quinn and Dana** (the Grokbot agents), **Claude**, and the humans (Letty, Marvin). Each agent is a character at its own station. Its status, what it's doing right now, and its recent work all come from [Squad CRM](https://github.com/letty420gmc-arch/Grok-Bot-s-CRM-).

## What you see

| | |
|---|---|
| **Stations** | The pipeline runs clockwise around Top G's hub: Hunter (radar), Jordan (mailbox), Quinn (meeting table), Dana (build blocks). Letty and Marvin have approval desks at the front. Claude has a lab on its own island. |
| **Status** | The ring under each character shows its status. Green means working (acted in the last 15 min), blue means active in the last 6 h, grey means idle, red means needs help (an open high or urgent escalation), and amber means waiting on you (batches to approve, escalations sent to Letty). A light beam marks anyone who needs attention. |
| **Monitors** | Each desk screen shows the agent's current status and its last six actions. |
| **Live events** | When an agent writes to the CRM, its character hops and a speech bubble says what it did. Hand-offs fly a glowing packet to the next station: a new lead goes to Jordan, a reply to Quinn, a signed deal to Dana, an escalation to Top G, and a batch to Letty. |
| **Panels** | The squad roster is on the left. Click a card or a character to fly to it and open its detail panel, with stats, recent work and an "Open in CRM" link. The live feed runs along the bottom. On a phone the roster becomes a strip and the detail panel opens as a bottom sheet. |

## Where the data comes from

* **Grokbot agents and humans:** Squad CRM's Supabase project. The world reads `agents`, `activity_log`, `escalations`, `approval_batches`, `leads` and `projects`. It **streams new `activity_log` rows over Supabase Realtime** (the CRM already publishes that table) and refreshes the rest every minute.
* **Security:** the world uses only the public anon key. Letty **signs in with her CRM email and password**, so Row Level Security applies exactly as it does in the CRM. The world only reads; it never writes. A signed-out visitor sees bundled sample data (the CRM's own demo export), clearly labelled **DEMO**.
* **Claude** is not a CRM agent. Its activity is the commits it ships to the repos in `VITE_CLAUDE_REPOS` (every Claude commit carries a `Co-Authored-By: Claude` line), read from GitHub's public API across all branches.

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
VITE_CLAUDE_REPOS=letty420gmc-arch/Grok-Bot-s-CRM-,letty420gmc-arch/agent-world
```

The service role key is never used.
