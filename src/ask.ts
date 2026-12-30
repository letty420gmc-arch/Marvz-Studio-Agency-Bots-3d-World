/**
 * Prompting an agent from its panel. Same tables, functions and rules as the CRM's Ask page
 * (src/lib/ask.ts there), so a conversation started here continues in the CRM and back.
 */
import { type Agent, crmLink, currentOffice, isMainCrm, supabase, timeAgo } from "./data";
import { esc } from "./world";
import { t } from "./i18n";

interface Connection {
  id: string; kind: "api_key" | "plan"; label: string; model: string | null; is_default: boolean; bridge_seen_at: string | null;
}
interface Prompt {
  id: string; agent_code: string; route: "ai" | "chat"; prompt: string; status: "queued" | "running" | "done" | "error";
  answer: string | null; error: string | null; model: string | null; created_at: string;
  /** What the agent did in the CRM while answering. */
  actions?: { tool: string; writes: boolean; ok: boolean; about?: string; error?: string }[];
}
export interface AskHooks {
  signIn(): void;
  attend(code: string | null): void;
  think(code: string, on: boolean): void;
  say(code: string, text: string): void;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const IDEAS = {
  agency: ["What did you do today?", "What is blocking you right now?", "What should we do next, and why?"],
  gigs: ["Which gigs should we go for first?", "What is blocking you right now?", "What did you do today?"],
};
/** Jobs an agent can finish in writing, whoever answers for it. */
const JOBS = {
  agency: ["Write a short status report I can forward to the team.", "Plan your next three tasks, in order, with what you need for each.", "Draft the next message that has to go out, ready to copy."],
  gigs: ["Rank the open gigs and say which to bid on today.", "Draft a proposal for the best open gig, ready to copy.", "Plan your next three tasks, in order, with what you need for each."],
};
/** A first job for each agent, one it can really finish in the CRM. */
const FIRST: Record<string, string> = {
  hunter: "Find 5 cafés in Austin, Texas without a website and add them as leads.",
  jordan: "Screen the new leads and write a first message for the ones that fit.",
  quinn: "Make a quote for the lead that is closest to buying.",
  dana: "Check every project and tell me what is late.",
  top_g: "Go through the pipeline, find what is stuck and flag it.",
  gig_scout: "Which open gigs are missing facts? Fill in what you can.",
  gig_qualifier: "Score every new gig and pass or drop it.",
  gig_bidder: "Write a proposal for the best qualified gig.",
  gig_lead: "Look at the open gigs and tell the team what to do today.",
};
const DID: Record<string, string> = {
  create_lead: "Added a lead",
  update_lead: "Updated a lead",
  set_lead_hold: "Changed a hold",
  screen_lead: "Screened a lead",
  create_draft: "Wrote a draft",
  revise_draft: "Rewrote a draft",
  create_follow_up: "Wrote a follow-up",
  submit_draft_batch: "Handed drafts to Marvin",
  add_discovery_note: "Saved a note",
  create_deal: "Made a quote",
  create_proposal: "Wrote a proposal",
  create_scope: "Wrote a scope of work",
  create_project: "Started a project",
  update_milestone: "Moved a milestone",
  add_lesson: "Saved a lesson",
  update_escalation: "Handled an escalation",
  request_recheck: "Asked for a recheck",
  raise_escalation: "Raised an escalation",
  create_gigs_bulk: "Added gigs",
  update_gig: "Updated a gig",
  qualify_gig: "Scored a gig",
  write_gig_proposal: "Wrote a gig proposal",
  post_message: "Posted in team chat",
};
const REFUSED: Record<string, string> = { duplicate: "already in the CRM", do_not_contact: "on the do-not-contact list", excluded_region: "in a region we don't work in" };
const JOB = /^Job:\s*/;
/** The plan bridge checks in every few seconds; two silent minutes means it is off. */
const usable = (c: Connection) => c.kind === "api_key" || (!!c.bridge_seen_at && Date.now() - +new Date(c.bridge_seen_at) < 120_000);
const waiting = (p: Prompt) => (p.status === "queued" || p.status === "running") && Date.now() - +new Date(p.created_at) < (p.route === "chat" ? 864e5 : 12 * 60_000);
/** The database hasn't been given the ask tables yet. */
const notSetUp = (e: { code?: string; message: string }) => e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202";

export class AskPanel {
  private agent: Agent | null = null;
  private live = false;
  /** Whether this account may prompt agents: only the two owners can. Unknown until asked. */
  private owner: boolean | null = null;
  private ready = true;
  private connections: Connection[] = [];
  private via = "";
  private threads = new Map<string, Prompt[]>();
  private drafts = new Map<string, string>();
  private tab: "work" | "chat" = "work";
  private kind: "ask" | "job" = "ask";
  private wantFocus = false;
  private sending = false;
  private poll = 0;
  private refreshed = 0;
  /** Goes up on every sign-out or office change, so late answers from before are dropped. */
  private era = 0;

  private text = $<HTMLTextAreaElement>("#ask-text");
  private select = $<HTMLSelectElement>("#ask-via");
  private chat = $("#chat");

  constructor(private hooks: AskHooks) {
    $("#ask").addEventListener("submit", (e) => { e.preventDefault(); void this.send(this.text.value); });
    this.text.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void this.send(this.text.value); }
    });
    this.text.addEventListener("input", () => { if (this.agent) this.drafts.set(this.agent.code, this.text.value); this.controls(); });
    this.text.addEventListener("focus", () => this.hooks.attend(this.agent?.code ?? null));
    this.text.addEventListener("blur", () => this.hooks.attend(null));
    $("#ask-kind").addEventListener("click", (e) => { const k = (e.target as HTMLElement).dataset.kind; if (k) { this.kind = k as "ask" | "job"; this.render(); this.text.focus(); } });
    this.select.addEventListener("change", () => { this.via = this.select.value; this.render(); });
    $("#ask-signin").addEventListener("click", () => this.hooks.signIn());
    $("#tabs").addEventListener("click", (e) => { const tab = (e.target as HTMLElement).dataset.tab; if (tab) { this.tab = tab as "work" | "chat"; this.render(); } });
    this.chat.addEventListener("click", (e) => { const q = (e.target as HTMLElement).closest<HTMLElement>("[data-ask]")?.dataset.ask; if (q) void this.send(q); });
  }

  /** Forget everything: another office, or signed out. */
  reset() {
    this.era++;
    for (const code of this.threads.keys()) this.hooks.think(code, false);
    this.owner = null; this.ready = true; this.connections = []; this.via = ""; this.threads.clear(); this.drafts.clear(); this.sending = false; this.refreshed = 0; this.tab = "work";
    clearTimeout(this.poll);
  }

  /** The agent whose panel is open (null when closed). Called on every refresh of the page. */
  show(agent: Agent | null, live: boolean) {
    const changed = agent?.code !== this.agent?.code || live !== this.live;
    this.agent = agent; this.live = live;
    if (changed) {
      this.error("");
      this.text.value = agent ? this.drafts.get(agent.code) ?? "" : "";
      this.hooks.attend(agent && document.activeElement === this.text ? agent.code : null);
      if (!agent) this.text.blur();
      else if (this.askable()) void this.load(true);
    }
    this.render();
  }

  /** Open the conversation with whoever's panel is showing, ready to type. */
  compose() { this.tab = "chat"; this.wantFocus = !matchMedia("(pointer: coarse)").matches; this.render(); }

  /** The job (or question) this agent still owes an answer to. */
  owes(code: string) { return this.threads.get(code)?.filter(waiting).pop()?.prompt.replace(JOB, "") ?? null; }

  private askable() { return !!this.agent && this.agent.kind === "ai" && this.live && isMainCrm() && this.owner !== false; }

  private async load(connections = false) {
    const c = supabase(), code = this.agent?.code, era = this.era;
    if (!c || !code) return;
    if (this.owner === null) {
      const uid = (await c.auth.getSession()).data.session?.user.id;
      const { data, error } = await c.from("agents").select("code").eq("auth_user_id", uid ?? "").limit(1);
      if (era !== this.era) return;
      if (error) { this.error(t("Couldn't check your account. Try again in a moment.")); return; }
      this.owner = ["letty", "marvin"].includes(data?.[0]?.code);
      this.render();
      if (!this.owner) return;
    }
    if (connections || Date.now() - this.refreshed > 30_000) {
      const { data, error } = await c.from("ai_connections").select("id,kind,label,model,is_default,bridge_seen_at").order("created_at");
      if (era !== this.era) return;
      if (error) { this.ready = !notSetUp(error); if (this.ready) this.error(error.message); this.render(); return; }
      this.refreshed = Date.now();
      this.connections = data as Connection[];
      const keep = this.via === "chat" || this.connections.some((x) => x.id === this.via);
      if (!keep || !this.via) this.via = (this.connections.find((x) => x.is_default && usable(x)) ?? this.connections.find(usable))?.id ?? "chat";
    }
    const { data, error } = await c.from("agent_prompts").select("id,agent_code,route,prompt,status,answer,error,model,created_at,actions")
      .eq("agent_code", code).order("created_at", { ascending: false }).limit(30);
    if (era !== this.era) return;
    if (error) this.error(error.message);
    else this.receive(code, (data as Prompt[]).reverse());
    this.render();
    this.schedule();
  }

  /** New state of a conversation: tell the robot what changed. */
  private receive(code: string, rows: Prompt[]) {
    const before = new Map((this.threads.get(code) ?? []).map((p) => [p.id, p]));
    this.threads.set(code, rows);
    this.hooks.think(code, rows.some((p) => p.route === "ai" && waiting(p)));
    const fresh = rows.filter((p) => p.status === "done" && before.has(p.id) && before.get(p.id)!.status !== "done").pop();
    if (fresh?.answer) this.hooks.say(code, fresh.answer.replace(/```[\s\S]*?(```|$)/g, "").replace(/[*`#]/g, "").trim().slice(0, 240));
  }

  /** Look for answers while any are due, for every agent that owes one, even with the panel closed. */
  private schedule() {
    clearTimeout(this.poll);
    const due = [...this.threads.values()].flat().filter(waiting);
    if (!due.length) return;
    const era = this.era;
    this.poll = window.setTimeout(async () => {
      const { data } = await supabase()!.from("agent_prompts").select("id,agent_code,route,prompt,status,answer,error,model,created_at,actions").in("id", due.map((p) => p.id));
      if (era !== this.era) return;
      for (const code of new Set(due.map((p) => p.agent_code))) {
        const now = new Map(((data ?? []) as Prompt[]).map((p) => [p.id, p]));
        this.receive(code, this.threads.get(code)!.map((p) => now.get(p.id) ?? p));
      }
      this.render(); this.schedule();
    }, due.some((p) => p.route === "ai") ? 1500 : 10_000);
  }

  private async send(question: string) {
    const said = question.trim(), c = supabase(), q = said && this.kind === "job" && !JOB.test(said) ? `Job: ${said}` : said, agent = this.agent, era = this.era, via = this.route();
    if (!c || !agent || !q || this.sending || !this.askable()) return;
    if (!via) { this.error(t("Connect an AI first.")); return; }
    this.sending = true; this.tab = "chat"; this.error(""); this.render();
    const { data, error } = await c.rpc("ask_agent", { p_agent: agent.code, p_prompt: q, p_route: via === "chat" ? "chat" : "ai", p_connection: via === "chat" ? null : via, p_source: "world" });
    if (era !== this.era) return;
    this.sending = false;
    if (error) { this.error(notSetUp(error) ? t("Prompting isn't switched on in the CRM yet.") : error.message); this.render(); return; }
    const row = data as Prompt & { kind: string | null };
    this.drafts.delete(agent.code);
    if (this.agent?.code === agent.code) this.text.value = "";
    this.receive(agent.code, [...(this.threads.get(agent.code) ?? []), row]);
    this.render(); this.schedule();
    if (row.kind !== "api_key") return; // a plan's bridge or the bot itself picks it up
    const run = await c.functions.invoke("squad-ai", { body: { action: "run", prompt: row.id } });
    if (!run.error || era !== this.era) return;
    const res = (run.error as { context?: Response }).context;
    const why = res && typeof res.json === "function" ? (await res.json().catch(() => null))?.error : null;
    this.receive(agent.code, this.threads.get(agent.code)!.map((p) => p.id === row.id ? { ...p, status: "error", error: why ?? t("Could not reach the server. Check your connection and try again.") } : p));
    this.render();
  }

  // ---------------------------------------------------------------- drawing
  /** Claude is not in team chat, so that route is not offered there. */
  private route() { return this.via === "chat" && this.agent?.code === "claude" ? this.connections.find(usable)?.id ?? "" : this.via; }
  private error(s: string) { $("#ask-err").textContent = s; }

  private controls() {
    $<HTMLButtonElement>("#ask button[type=submit]").disabled = this.sending || !this.text.value.trim() || !this.route();
  }

  private render() {
    const a = this.agent;
    if (!a) return;
    const ai = a.kind === "ai" && isMainCrm();
    const can = this.askable() && this.ready;
    const tabs = ai && (!this.live || this.askable());
    const tab = tabs ? this.tab : "work";
    $("#tabs").hidden = !tabs;
    document.querySelectorAll<HTMLElement>("#tabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    $("#detail-body").hidden = tab !== "work"; this.chat.hidden = tab !== "chat";
    $("#ask").hidden = !can;
    const signin = $("#ask-signin"); signin.hidden = !ai || this.live; signin.textContent = t("Sign in to talk to {0}", a.name);
    document.querySelectorAll<HTMLElement>("#ask-kind [data-kind]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === this.kind)));
    this.text.placeholder = this.kind === "job" ? t("Give {0} a job…", a.name) : t("Message {0}…", a.name);

    const options = [
      ...(this.route() ? [] : [`<option value="">${t("Nothing connected yet")}</option>`]),
      ...this.connections.map((c) => `<option value="${esc(c.id)}" ${usable(c) ? "" : "disabled"}>${esc(c.label)}${c.model ? ` · ${esc(c.model)}` : ""}${usable(c) ? "" : t(" (bridge is off)")}</option>`),
      ...(a.code === "claude" ? [] : [`<option value="chat">${t("Team chat")}</option>`]),
    ].join("");
    if (this.select.dataset.html !== options) { this.select.dataset.html = options; this.select.innerHTML = options; }
    this.select.value = this.route();
    $("#ask-hint").textContent = this.route() === "chat" ? t("Posted to team chat, where {0} answers and the whole team can read it.", a.name)
      : this.kind === "job" ? (this.connections.find((c) => c.id === this.route())?.kind === "plan" ? t("{0} writes the work for you here. Nothing is changed in the CRM or sent to anyone.", a.name) : t("{0} does its part of the work in the CRM. Nothing is sent to anyone outside, and only Marvin approves.", a.name)) : "";
    if (this.wantFocus && can) { this.wantFocus = false; this.text.focus({ preventScroll: true }); }
    const link = $<HTMLAnchorElement>("#ask-connect"), href = crmLink("/connections");
    link.hidden = !href; if (href) link.href = href;
    this.controls();
    if (tab === "chat") this.conversation(a);
  }

  private conversation(a: Agent) {
    const rows = this.threads.get(a.code);
    let html: string;
    if (!this.live) html = `<div class="chat-empty"><p>${t("Sign in with your CRM account to give {0} a prompt. It answers with what is in the CRM right now.", esc(a.name))}</p></div>`;
    else if (!this.ready) html = `<div class="chat-empty"><p>${t("Prompting isn't switched on in the CRM yet. Once its latest update is live, you can talk to {0} here.", esc(a.name))}</p></div>`;
    else if (!rows) html = `<div class="chat-empty"><p>${t("Loading…")}</p></div>`;
    else if (!rows.length && !this.sending) html = `<div class="chat-empty"><p>${t("{0} answers as {1}, sees the CRM right now and can do its own part of the work in it. Nothing is sent to anyone outside, and only Marvin approves.", esc(a.name), esc(t(a.title).toLowerCase()))}</p>`
      + (this.connections.length ? "" : `<p class="no-ai">${t("No AI is connected yet. Use <b>Connect AI</b> below to add DeepSeek, Claude, ChatGPT or another one, and {0} answers within moments.", esc(a.name))}</p>`)
      + [...(this.kind === "job" && FIRST[a.code] ? [FIRST[a.code]] : []), ...(this.kind === "job" ? JOBS : IDEAS)[currentOffice().team]].map((q) => t(q)).map((q) => `<button class="idea" data-ask="${esc(q)}">${esc(q)}</button>`).join("") + `</div>`;
    else html = rows.map((p) => `<div class="me">${JOB.test(p.prompt) ? `<i class="job">${t("Job")}</i>` : ""}${esc(p.prompt.replace(JOB, ""))}</div>${reply(p, a)}`).join("");
    if (this.chat.dataset.html === html) return;
    this.chat.dataset.html = html; this.chat.innerHTML = html;
    this.chat.style.setProperty("--c", a.color);
    // Start at the latest question, so a long answer is read from its beginning.
    const last = [...this.chat.querySelectorAll<HTMLElement>(".me")].pop();
    this.chat.scrollTop = last ? last.offsetTop - this.chat.offsetTop : 0;
  }
}

function reply(p: Prompt, a: Agent) {
  const meta = `<small>${timeAgo(p.created_at)}${p.route === "chat" ? ` · ${t("team chat")}` : p.model ? ` · ${esc(p.model)}` : ""}</small>`;
  const did = (p.actions ?? []).filter((x) => x.writes).map((x) => `<li class="${x.ok ? "ok" : "no"}">${esc(t(DID[x.tool] ?? x.tool))}${x.about ? ` · <b>${esc(x.about)}</b>` : ""}${x.ok ? "" : ` · ${esc(t("Refused: {0}", t(REFUSED[x.error ?? ""] ?? x.error ?? "")))}`}</li>`).join("");
  const done = did ? `<ul class="did">${did}</ul>` : "";
  if (p.status === "done") return `<div class="reply">${done}${format(p.answer ?? "")}${meta}</div>`;
  if (p.status === "error") return `<div class="reply bad" role="alert">${done}<p>${esc(p.error ?? t("Something went wrong."))}</p><button class="again" data-ask="${esc(p.prompt)}">${t("Ask again")}</button>${meta}</div>`;
  if (!waiting(p)) return `<div class="reply"><p>${t("No reply came back.")}</p>${meta}</div>`;
  return `<div class="reply">${done}<p>${p.route === "chat" ? t("Posted in team chat. Waiting for {0} to answer.", esc(a.name)) : p.actions?.length ? t("{0} is working", esc(a.name)) : t("{0} is thinking", esc(a.name))} <span class="dots"><b></b><b></b><b></b></span></p></div>`;
}

/** Plain text with **bold**, `code` and ``` blocks; everything is escaped first. */
function format(answer: string) {
  return answer.split(/^```[^\n]*\n?/m).map((part, i) => {
    const text = esc(part.replace(/\n$/, ""));
    if (!text.trim()) return "";
    if (i % 2) return `<pre><code>${text}</code></pre>`;
    return `<p>${text.trim().replace(/^#{1,4} (.+)$/gm, "**$1**").replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`\n]+)`/g, "<code>$1</code>")}</p>`;
  }).join("");
}
