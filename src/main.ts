import "./style.css";
import { turn } from "./turn";
import { World, esc } from "./world";
import {
  type Activity, type AgentState, type Mode, type Snapshot,
  crmLink, currentSession, deriveStates, duration, findOffice, kpis,
  currentOffice, emptySnapshot, lastOfficeId, officeLive, offices, setOffice, handoffTarget, loadClaude, loadDemo, loadLive,
  myCode, signIn, signOut, STATUS_LABEL, subscribeActivity, timeAgo, verb,
} from "./data";
import { statsHtml } from "./stats";
import { AskPanel } from "./ask";
import { Roam } from "./roam";
import { LOCALE, t, translatePage } from "./i18n";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let world: World;
let ask: AskPanel;
let roam: Roam;
let snap: Snapshot;
let claude: Activity[] = [];
let states: AgentState[] = [];
let mode: Mode = "demo";
let selected: string | null = null;
let unsubscribe: (() => void) | null = null;
let timers: number[] = [];
let statsOpen = false;

function render() {
  // Claude builds for the whole studio, so it lives in the main office only.
  states = deriveStates(snap, claude, isMain());
  world.setAgents(states);
  renderKpis();
  renderRoster();
  renderDetail();
  renderFeed();
  renderStats();
  roam.render(states);
}

const usd = (n: number) => n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${Math.round(n)}`;
const num = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

function renderKpis() {
  setHtml($("#kpis"), kpis(snap, states).map((k) =>
    `<button class="kpi ${k.warn ? "warn" : ""}" data-stats title="${t("Open the CRM view")}"><b>${esc(k.value)}</b><small>${esc(k.label)}</small></button>`).join(""));
}

/** The CRM view overlay: the same tiles, queue, funnel and workload as the CRM's own dashboard. */
function renderStats() {
  const el = $("#stats");
  el.hidden = !statsOpen;
  $("#stats-btn").setAttribute("aria-pressed", String(statsOpen));
  if (!statsOpen || !snap) return;
  const top = el.scrollTop;
  if (!setHtml(el, statsHtml(snap, states, currentOffice().name))) return;
  el.scrollTop = top;
}
function setStats(open: boolean) { statsOpen = open; $("#detail").classList.toggle("behind", open); syncUrl(); renderStats(); }
$("#stats").addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  if (el.closest(".x")) { setStats(false); return; }
  const agent = el.closest<HTMLElement>("[data-agent]")?.dataset.agent;
  if (agent) { setStats(false); world.select(agent); }
});
$("#kpis").addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("[data-stats]")) setStats(!statsOpen); });
$("#stats-btn").addEventListener("click", () => setStats(!statsOpen));

/** Keep the address bar in step (office, agent, stats) so a view can be shared or opened from the CRM. */
function syncUrl() {
  const q = new URLSearchParams({ office: currentOffice().id });
  if (selected) q.set("agent", selected);
  if (statsOpen) q.set("view", "stats"); else if (world.walking) q.set("view", "walk");
  history.replaceState(null, "", `${location.pathname}?${q}`);
}

function bars(daily: number[], color: string) {
  const max = Math.max(1, ...daily);
  const days = daily.map((_, i) => new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString(LOCALE, { weekday: "narrow" }));
  return `<div class="bars">${daily.map((v, i) => `<div title="${t("{0} actions", v)}"><i style="height:${Math.max(4, (v / max) * 100)}%;background:${color};opacity:${v ? 1 : 0.25}"></i><small>${days[i]}</small></div>`).join("")}</div>`;
}

function rhythm(hourly: number[], color: string) {
  const max = Math.max(1, ...hourly);
  const total = hourly.reduce((a, b) => a + b, 0);
  let peak = "";
  if (total) {
    // The busiest 4-hour window is the agent's usual shift.
    let best = 0, at = 0;
    for (let h = 0; h < 24; h++) {
      const w = hourly[h] + hourly[(h + 1) % 24] + hourly[(h + 2) % 24] + hourly[(h + 3) % 24];
      if (w > best) { best = w; at = h; }
    }
    const fmt = (h: number) => new Date(2000, 0, 1, h % 24).toLocaleTimeString(LOCALE, { hour: "numeric" });
    peak = t("Busiest {0}–{1}", fmt(at), fmt(at + 4));
  }
  return `<div class="rhythm">${hourly.map((v, h) => `<i title="${t("{0}:00 · {1} actions", h, v)}" style="background:${color};opacity:${v ? 0.2 + 0.8 * v / max : 0.06}"></i>`).join("")}</div>
    <div class="rhythm-axis">${["12a", "6a", "12p", "6p"].map((h) => `<span>${t(h)}</span>`).join("")}<span>${esc(peak || t("No activity in 2 weeks"))}</span></div>`;
}

function renderRoster() {
  const order = ["top_g", "hunter", "jordan", "quinn", "dana", "gig_lead", "gig_scout", "gig_qualifier", "gig_bidder", "claude", "marvin", "letty"];
  const sorted = [...states].sort((a, b) => idx(order, a.agent.code) - idx(order, b.agent.code));
  const html = !sorted.length ? `<p class="empty-office">${t("No agents here yet. Sign in with this team's CRM account and its agents move in.")}</p>` : sorted.map((s) => `
    <button class="card ${s.agent.code === selected ? "sel" : ""} st-${s.status}" data-code="${s.agent.code}" style="--c:${s.agent.color}">
      <span class="avatar">${esc(s.agent.name.slice(0, 1))}</span>
      <span class="who"><b>${esc(s.agent.name)}</b><small>${esc(t(s.agent.title))}</small></span>
      <span class="pill">${esc(STATUS_LABEL[s.status])}</span>
      <span class="doing">${esc(s.statusText)}</span>
    </button>`).join("");
  if (!setHtml($("#roster"), html)) return;
  $("#roster").querySelectorAll<HTMLButtonElement>(".card").forEach((b) =>
    b.addEventListener("click", () => world.select(b.dataset.code === selected ? null : b.dataset.code!)));
}

function renderDetail() {
  const el = $("#detail"), body = $("#detail-body");
  const s = states.find((x) => x.agent.code === selected);
  if (!s) { el.classList.remove("open"); ask.show(null, mode === "live"); return; }
  const wasOpen = el.classList.contains("open");
  el.classList.add("open");
  const href = s.agent.code === "claude" ? "" : crmLink(`${snap.team === "gigs" ? "/gigs" : "/activity"}?agent=${encodeURIComponent(s.agent.code)}`);
  const link = href ? `<a class="crm" href="${esc(href)}" target="_blank" rel="noopener">${esc(t("Open {0} in CRM ↗", s.agent.name))}</a>` : "";
  if (setHtml($("#detail-head"), `
    <header style="--c:${s.agent.color}">
      <span class="avatar big">${esc(s.agent.name.slice(0, 1))}</span>
      <div><h2>${esc(s.agent.name)}</h2><p>${esc(t(s.agent.title))} · ${s.agent.kind === "ai" ? t("AI agent") : t("Human")}</p></div>
      <button class="x" aria-label="${t("Close")}">✕</button>
    </header>`)) $("#detail-head .x").addEventListener("click", () => world.select(null));
  ask.show(s.agent, mode === "live");
  const html = `
    <div class="now st-${s.status}"><span class="pill">${esc(STATUS_LABEL[s.status])}</span><p>${esc(s.statusText)}</p>
      <small>${s.onTaskSince ? `${t("On this run of work for {0}", `<b>${duration(s.onTaskSince)}</b>`)} · ` : ""}${s.last ? t("Last action {0}", timeAgo(s.last.created_at)) : t("No actions yet")}</small></div>
    ${s.agent.description ? `<p class="desc">${esc(t(s.agent.description))}</p>` : ""}
    <h3>${t("Results")}</h3>
    <div class="stats">${s.stats.map((x) => `<div class="${x.warn ? "warn" : ""}"><b>${esc(String(x.value))}</b><small>${esc(x.label)}</small></div>`).join("")}
      <div class="${s.tokensToday === null ? "muted" : ""}"><b>${s.tokensToday === null ? "–" : num(s.tokensToday)}</b>
        <small>${s.tokensToday === null ? (s.agent.kind === "ai" ? t("Tokens: not reported yet") : t("Tokens: n/a")) : t("Tokens today · {0} this week", num(s.tokensWeek ?? 0))}</small></div>
    </div>
    <h3>${t("Last 7 days")}</h3>${bars(s.daily, s.agent.color)}
    <h3>${esc(t("When {0} works", s.agent.name))}</h3>${rhythm(s.hourly, s.agent.color)}
    ${s.upNext.length ? `<h3>${t("Up next")}</h3><ul class="next">${s.upNext.map((n) => `<li class="${n.warn ? "warn" : ""}"><span>${esc(n.when)}</span>${esc(n.what)}</li>`).join("")}</ul>` : ""}
    <h3>${t("Recent work")}</h3>
    <ol class="log">${s.recent.length ? s.recent.map((a) => `
      <li><span>${esc(verb(a.action))}</span><p>${esc(a.summary)}</p><time>${timeAgo(a.created_at)}</time></li>`).join("")
      : `<li class="empty">${t("Nothing in the last two weeks.")}</li>`}</ol>
    ${link}`;
  const top = body.scrollTop;
  if (setHtml(body, html) && wasOpen) body.scrollTop = top;
}

// Claude builds for the whole studio; it lives in the agency office.
const isMain = () => currentOffice().id === "agency";

function renderFeed() {
  const all = [...snap.activity, ...(isMain() ? claude : [])].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)).slice(0, 30);
  const color = (code: string | null) => states.find((s) => s.agent.code === code)?.agent.color ?? "#888";
  const name = (code: string | null) => states.find((s) => s.agent.code === code)?.agent.name ?? code ?? t("System");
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
  pill.textContent = m === "live" ? t("LIVE") : t("DEMO");
  document.body.dataset.mode = m;
  document.body.dataset.office = currentOffice().id;
  pill.className = `mode ${m}`;
  $("#note").textContent = note;
  $("#auth").textContent = m === "live" ? t("Sign out") : officeLive() ? t("Sign in") : "";
  $("#auth").hidden = !officeLive();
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
  $("#note").textContent = t("Loading the CRM…");
  snap = await loadLive();
  setMode("live", t("Connecting to realtime…"));
  render();
  if (world.walking) void walk(); // you are yourself now, not the sample visitor
  unsubscribe = subscribeActivity(onNewActivity, (s) => {
    $("#note").textContent = s === "SUBSCRIBED" ? t("Streaming from Squad CRM") : t("Realtime: {0}", s.toLowerCase());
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
  const handoffs = pool.filter((a) => handoffTarget(a));
  timers.push(window.setInterval(() => {
    // Every other replayed event is a hand-off, so you can watch deliveries between stations.
    const from = handoffs.length && Math.random() < 0.5 ? handoffs : pool;
    const src = from[Math.floor(Math.random() * from.length)];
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
  const o = currentOffice();
  $("#login-title").textContent = t("Sign in to {0}", o.name);
  $("#login-sub").textContent = o.external
    ? t("Use the CRM account for {0}'s team. This office keeps its own sign-in, so its agents never mix with another team's.", o.name)
    : t("Use the same email and password as the CRM. One sign-in opens every office your account can see; each office shows only its own team.");
  $("#login-demo").textContent = o.demo ? t("Keep watching the demo") : t("Not now");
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
    $("#login-err").textContent = t((err as Error).message);
  } finally { btn.disabled = false; }
});
$("#login-demo").addEventListener("click", () => $<HTMLDialogElement>("#login").close());
$("#auth").addEventListener("click", async () => {
  if (mode === "live") { await signOut(); ask.reset(); await enterOffice(currentOffice().id); }
  else openLogin();
});

// ---------------------------------------------------------------- offices
function renderOfficeMenu() {
  const list = offices();
  $("#office-name").textContent = currentOffice().name;
  $("#office-menu").innerHTML = list.map((o, i) => `
    <div class="mi ${o.id === currentOffice().id ? "on" : ""}">
      <button role="menuitem" data-office="${esc(o.id)}"><span class="sw sw${i % 4}"></span>${esc(o.name)}<small>${o.team === "gigs" ? t("Gigs in the CRM") : o.external ? t("Other CRM") : t("Agency in the CRM")}</small></button>
    </div>`).join("");
}
$("#office-btn").addEventListener("click", (e) => {
  e.stopPropagation();
  const m = $("#office-menu");
  m.hidden = !m.hidden;
  $("#office-btn").setAttribute("aria-expanded", String(!m.hidden));
  if (!m.hidden) renderOfficeMenu();
});
document.addEventListener("click", () => { $("#office-menu").hidden = true; });
$("#office-menu").addEventListener("click", async (e) => {
  e.stopPropagation();
  const el = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null;
  if (!el) return;
  $("#office-menu").hidden = true;
  if (el.dataset.office && el.dataset.office !== currentOffice().id) await enterOffice(el.dataset.office);
});

/** Move into an office: empty the plaza, load that team (its own session), re-theme the sky. */
async function enterOffice(id: string) {
  clearTimers();
  const walking = world.walking;
  setOffice(id);
  const o = currentOffice();
  world.reset();
  ask.reset();
  world.setTheme(offices().findIndex((x) => x.id === o.id));
  $("#roster-title").textContent = o.team === "gigs" ? t("Job hunting team") : t("The squad");
  selected = null;
  renderOfficeMenu();
  if (officeLive() && await currentSession()) {
    try { await startLive(); if (walking) await walk(); syncUrl(); return; }
    catch (err) { if (o.demo) { startDemo(t("Couldn't load the CRM: {0}", (err as Error).message)); return; } }
  }
  if (o.demo) {
    startDemo(officeLive() ? t("Sample data: sign in with your CRM account for live data") : t("Sample data"));
    if (walking) await walk();
    syncUrl();
  } else {
    clearTimers();
    snap = emptySnapshot();
    setMode("demo", t("Sign in with {0}'s CRM account to bring its team in", o.name));
    $("#mode").textContent = t("EMPTY");
    render();
  }
  if (officeLive()) openLogin();
}
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $<HTMLDialogElement>("#login").open) return;
  if (selected) world.select(null); else if (world.walking) world.leave();
});

/** Step into the plaza as whoever is signed in (signed out: as Letty). */
async function walk() {
  const code = mode === "live" ? await myCode().catch(() => null) : null;
  if (statsOpen) setStats(false);
  world.enter(code);
}

// ---------------------------------------------------------------- boot
$("#turn-btn").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); void turn(); });
addEventListener("resize", () => { $("#turn-btn span").textContent = t(document.documentElement.hasAttribute("data-sideways") ? "Upright" : "Sideways"); });

async function boot() {
  translatePage();
  world = new World($("#scene"));
  (window as unknown as { squadWorld: World }).squadWorld = world; // for tests and the browser console
  ask = new AskPanel({
    signIn: () => openLogin(),
    attend: (code) => world.attend(code),
    think: (code, on) => world.think(code, on),
    say: (code, text) => world.say(code, text),
  });
  roam = new Roam(world, {
    start: () => void walk(), changed: () => syncUrl(), owes: (code) => ask.owes(code),
    open: (code, talk) => { world.select(code); if (talk) ask.compose(); },
  });
  world.onSelect = (code) => { selected = code; if (code && statsOpen) setStats(false); renderRoster(); renderDetail(); roam.render(states); syncUrl(); };
  refreshClaude();
  setInterval(refreshClaude, 10 * 60_000);
  setInterval(() => snap && render(), 30_000); // statuses age even when nothing happens

  // Links from the CRM open a team's office, an agent and/or the CRM view: ?office=gigs&agent=gig_scout&view=stats
  const q = new URLSearchParams(location.search);
  const start = findOffice(q.get("office")) ?? findOffice(lastOfficeId()) ?? offices()[0];
  await enterOffice(start.id);
  const agent = q.get("agent");
  if (agent && states.some((s) => s.agent.code === agent)) world.select(agent);
  if (q.get("view") === "stats") setStats(true);
  if (q.get("view") === "walk") await walk();
}
boot();

function idx(arr: string[], v: string) { const i = arr.indexOf(v); return i < 0 ? 99 : i; }
