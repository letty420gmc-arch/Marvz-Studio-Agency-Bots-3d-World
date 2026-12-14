import "./style.css";
import { World, esc } from "./world";
import {
  type Activity, type AgentState, type Mode, type Snapshot,
  CRM_URL, currentSession, deriveStates, handoffTarget, liveConfigured, loadClaude, loadDemo, loadLive,
  signIn, signOut, STATUS_LABEL, subscribeActivity, supabase, timeAgo, verb,
} from "./data";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let world: World;
let snap: Snapshot;
let claude: Activity[] = [];
let states: AgentState[] = [];
let mode: Mode = "demo";
let selected: string | null = null;
let unsubscribe: (() => void) | null = null;
let timers: number[] = [];

function render() {
  states = deriveStates(snap, claude);
  world.setAgents(states);
  renderRoster();
  renderDetail();
  renderFeed();
}

function renderRoster() {
  const order = ["top_g", "hunter", "jordan", "quinn", "dana", "claude", "letty", "marvin"];
  const sorted = [...states].sort((a, b) => idx(order, a.agent.code) - idx(order, b.agent.code));
  const html = sorted.map((s) => `
    <button class="card ${s.agent.code === selected ? "sel" : ""} st-${s.status}" data-code="${s.agent.code}" style="--c:${s.agent.color}">
      <span class="avatar">${esc(s.agent.name.slice(0, 1))}</span>
      <span class="who"><b>${esc(s.agent.name)}</b><small>${esc(s.agent.title)}</small></span>
      <span class="pill">${esc(STATUS_LABEL[s.status])}</span>
      <span class="doing">${esc(s.statusText)}</span>
    </button>`).join("");
  if (!setHtml($("#roster"), html)) return;
  $("#roster").querySelectorAll<HTMLButtonElement>(".card").forEach((b) =>
    b.addEventListener("click", () => world.select(b.dataset.code === selected ? null : b.dataset.code!)));
}

function renderDetail() {
  const el = $("#detail");
  const s = states.find((x) => x.agent.code === selected);
  if (!s) { el.classList.remove("open"); return; }
  const wasOpen = el.classList.contains("open");
  el.classList.add("open");
  const link = s.agent.code === "claude" ? "" : CRM_URL
    ? `<a class="crm" href="${esc(CRM_URL)}/activity?agent=${encodeURIComponent(s.agent.code)}" target="_blank" rel="noopener">Open in CRM ↗</a>` : "";
  const html = `
    <header style="--c:${s.agent.color}">
      <span class="avatar big">${esc(s.agent.name.slice(0, 1))}</span>
      <div><h2>${esc(s.agent.name)}</h2><p>${esc(s.agent.title)} · ${s.agent.kind === "ai" ? "AI agent" : "Human"}</p></div>
      <button class="x" aria-label="Close">✕</button>
    </header>
    <div class="now st-${s.status}"><span class="pill">${esc(STATUS_LABEL[s.status])}</span><p>${esc(s.statusText)}</p>
      ${s.last ? `<small>Last action ${timeAgo(s.last.created_at)}</small>` : ""}</div>
    ${s.agent.description ? `<p class="desc">${esc(s.agent.description)}</p>` : ""}
    <div class="stats">${s.stats.map((x) => `<div class="${x.warn ? "warn" : ""}"><b>${esc(String(x.value))}</b><small>${esc(x.label)}</small></div>`).join("")}</div>
    <h3>Recent work</h3>
    <ol class="log">${s.recent.length ? s.recent.map((a) => `
      <li><span>${esc(verb(a.action))}</span><p>${esc(a.summary)}</p><time>${timeAgo(a.created_at)}</time></li>`).join("")
      : `<li class="empty">Nothing in the last two weeks.</li>`}</ol>
    ${link}`;
  const top = el.scrollTop;
  if (!setHtml(el, html)) return;
  if (wasOpen) el.scrollTop = top;
  el.querySelector(".x")!.addEventListener("click", () => world.select(null));
}

function renderFeed() {
  const all = [...snap.activity, ...claude].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)).slice(0, 30);
  const color = (code: string | null) => states.find((s) => s.agent.code === code)?.agent.color ?? "#888";
  const name = (code: string | null) => states.find((s) => s.agent.code === code)?.agent.name ?? code ?? "System";
  setHtml($("#feed"), all.map((a) => `
    <li style="--c:${color(a.agent_code)}"><b>${esc(name(a.agent_code))}</b> ${esc(a.summary)} <time>${timeAgo(a.created_at)}</time></li>`).join(""));
}

/** Replace an element's HTML only when it changed, so clicks and scroll positions survive refreshes. */
function setHtml(el: HTMLElement, html: string) {
  if (el.dataset.html === html) return false;
  el.dataset.html = html; el.innerHTML = html; return true;
}

function setMode(m: Mode, note = "") {
  mode = m;
  const pill = $("#mode");
  pill.textContent = m === "live" ? "LIVE" : "DEMO";
  pill.className = `mode ${m}`;
  $("#note").textContent = note;
  $("#auth").textContent = m === "live" ? "Sign out" : liveConfigured ? "Sign in for live data" : "";
  $("#auth").hidden = !liveConfigured;
}

function onNewActivity(a: Activity) {
  if (snap.activity.some((x) => x.id === a.id)) return;
  snap.activity.push(a);
  if (snap.activity.length > 600) snap.activity.shift();
  render();
  world.pulse(a, handoffTarget(a));
}

function clearTimers() { timers.forEach(clearInterval); timers = []; unsubscribe?.(); unsubscribe = null; }

async function startLive() {
  clearTimers();
  $("#note").textContent = "Loading the CRM…";
  snap = await loadLive();
  setMode("live", "Connecting to realtime…");
  render();
  unsubscribe = subscribeActivity(onNewActivity, (s) => {
    $("#note").textContent = s === "SUBSCRIBED" ? "Streaming from Squad CRM" : `Realtime: ${s.toLowerCase()}`;
  });
  // Escalations, batches and leads aren't streamed, so refresh them every minute.
  timers.push(window.setInterval(async () => {
    try { const fresh = await loadLive(); const seen = new Set(snap.activity.map((x) => x.id));
      const missed = fresh.activity.filter((x) => !seen.has(x.id));
      snap = fresh; render(); missed.slice(-3).forEach((a) => world.pulse(a, handoffTarget(a)));
    } catch { /* keep the last good state */ }
  }, 60_000));
}

function startDemo(note: string) {
  clearTimers();
  snap = loadDemo();
  setMode("demo", note);
  render();
  // Replay past work so the world moves; clearly labelled as demo.
  const pool = snap.activity.filter((a) => a.agent_code);
  timers.push(window.setInterval(() => {
    const src = pool[Math.floor(Math.random() * pool.length)];
    onNewActivity({ ...src, id: `demo-${Date.now()}`, created_at: new Date().toISOString() });
  }, 6000));
}

async function refreshClaude() {
  claude = await loadClaude();
  if (snap) render();
}

// ---------------------------------------------------------------- auth UI
function openLogin(err = "") {
  const d = $<HTMLDialogElement>("#login");
  $("#login-err").textContent = err;
  if (!d.open) d.showModal();
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target as HTMLFormElement;
  const btn = f.querySelector("button[type=submit]") as HTMLButtonElement;
  btn.disabled = true;
  try {
    await signIn((f.email as HTMLInputElement).value, (f.password as HTMLInputElement).value);
    $<HTMLDialogElement>("#login").close();
    await startLive();
  } catch (err) {
    $("#login-err").textContent = (err as Error).message;
  } finally { btn.disabled = false; }
});
$("#login-demo").addEventListener("click", () => $<HTMLDialogElement>("#login").close());
$("#auth").addEventListener("click", async () => {
  if (mode === "live") { await signOut(); startDemo("Signed out: showing sample data"); }
  else openLogin();
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && selected) world.select(null);
});

// ---------------------------------------------------------------- boot
async function boot() {
  world = new World($("#scene"));
  world.onSelect = (code) => { selected = code; renderRoster(); renderDetail(); };
  refreshClaude();
  setInterval(refreshClaude, 10 * 60_000);
  setInterval(() => snap && render(), 30_000); // statuses age even when nothing happens

  if (liveConfigured && await currentSession()) {
    try { await startLive(); return; }
    catch (err) { startDemo("Couldn't load the CRM: " + (err as Error).message); return; }
  }
  startDemo(liveConfigured ? "Sample data: sign in with your CRM account for live data" : "Sample data");
  if (liveConfigured) openLogin();
  supabase()?.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT" && mode === "live") startDemo("Session ended"); });
}
boot();

function idx(arr: string[], v: string) { const i = arr.indexOf(v); return i < 0 ? 99 : i; }
