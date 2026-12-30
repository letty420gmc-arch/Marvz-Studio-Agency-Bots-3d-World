/** Walking the plaza yourself: keys, thumb stick, the row of agents to walk to, and the card of whoever is next to you. */
import { t } from "./i18n";
import { type AgentState, STATUS_LABEL } from "./data";
import { centre } from "./turn";
import { type World, esc } from "./world";

export interface RoamHooks {
  start(): void;
  changed(): void;
  /** Open an agent's panel; `talk` = ready to type. */
  open(code: string, talk: boolean): void;
  owes(code: string): string | null;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, dialog");

export class Roam {
  private near: string | null = null;
  private states: AgentState[] = [];
  private down = new Set<string>();
  private stick: { id: number; x: number; y: number } | null = null;
  private helped = 0;

  constructor(private world: World, private hooks: RoamHooks) {
    addEventListener("resize", () => this.release());
    world.onWalk = (on) => this.toggle(on);
    world.onNear = (code) => { this.near = code; this.card(); };
    $("#walk-btn").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); hooks.start(); });
    $("#walk-exit").addEventListener("click", () => world.leave());
    $("#walk-team").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-go]"); if (b) { b.blur(); world.select(b.dataset.go!); } });
    $("#walk-near").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-open]"); if (b && this.near) hooks.open(this.near, b.dataset.open === "talk"); });

    addEventListener("keydown", (e) => {
      if (!world.walking || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code in KEYS || e.key === "Shift") { if (e.code in KEYS) e.preventDefault(); this.down.add(e.key === "Shift" ? "Shift" : e.code); this.push(); }
      else if (e.code === "KeyE" && !e.repeat && this.near) { e.preventDefault(); this.release(); hooks.open(this.near, true); }
    });
    addEventListener("keyup", (e) => { if (this.down.delete(e.key === "Shift" ? "Shift" : e.code)) this.push(); });
    addEventListener("blur", () => this.release());
    document.addEventListener("focusin", (e) => { if (typing(e.target)) this.release(); });

    const pad = $("#walk-stick");
    pad.addEventListener("pointerdown", (e) => {
      this.stick = { id: e.pointerId, ...centre(pad) };
      pad.setPointerCapture(e.pointerId); this.tilt(e);
    });
    pad.addEventListener("pointermove", (e) => this.tilt(e));
    for (const n of ["pointerup", "pointercancel", "lostpointercapture"] as const) pad.addEventListener(n, (e) => { if (this.stick?.id === (e as PointerEvent).pointerId) this.release(); });
  }

  private push() {
    if (!this.world.walking) return;
    let x = 0, y = 0;
    for (const k of this.down) if (KEYS[k]) { x += KEYS[k][0]; y += KEYS[k][1]; }
    const l = Math.hypot(x, y) || 1;
    this.world.drive(x / l, y / l, this.down.has("Shift"));
  }

  private tilt(e: PointerEvent) {
    const s = this.stick; if (!s || s.id !== e.pointerId) return;
    let x = (e.clientX - s.x) / 46, y = (s.y - e.clientY) / 46; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    $("#walk-stick i").style.transform = `translate(${x * 38}px, ${-y * 38}px)`;
    if (l < 0.15) { this.world.drive(0, 0, false); return; }
    this.world.drive(x, y, l > 0.95); // all the way out is running
  }

  /** Let go of everything: another window, a text box, the end of the walk. */
  private release() {
    this.stick = null; this.down.clear(); $("#walk-stick i").style.transform = "";
    if (this.world.walking) this.world.drive(0, 0, false);
  }

  private toggle(on: boolean) {
    document.body.toggleAttribute("data-walk", on);
    $("#walk").hidden = !on;
    this.release(); this.render(this.states);
    if (on) {
      clearTimeout(this.helped); this.helped = window.setTimeout(() => { help.hidden = true; }, 14_000);
      const help = $("#walk-help"); help.hidden = false;
      help.textContent = matchMedia("(pointer: coarse)").matches ? t("Stick to walk, all the way out to run. Drag to look around. Tap someone to go to them.")
        : t("WASD or arrows to walk, Shift to run. Drag to look around. Click someone to go to them, E to talk.");
    }
    this.hooks.changed();
  }

  render(states: AgentState[]) {
    this.states = states;
    const on = this.world.walking, open = $("#detail").classList.contains("open");
    $("#walk-btn").hidden = on || !states.some((s) => s.agent.kind === "human");
    if (!on) return;
    this.world.cover(open ? $("#detail").offsetHeight / $("#scene").clientHeight : 0);
    const me = this.world.whereabouts().find((w) => w.me)?.code, sel = open ? $("#detail h2")?.textContent : null;
    set($("#walk-team"), states.filter((s) => s.agent.code !== me).map((s) =>
      `<button data-go="${esc(s.agent.code)}" class="st-${s.status} ${s.agent.name === sel ? "on" : ""}" style="--c:${esc(s.agent.color)}" title="${esc(s.statusText)}"><i></i>${esc(s.agent.name)}</button>`).join(""));
    this.card();
  }

  /** Who is next to you, what they are on, and how to talk to them. */
  private card() {
    const el = $("#walk-near"), s = this.states.find((x) => x.agent.code === this.near);
    el.hidden = !s || !this.world.walking || $("#detail").classList.contains("open");
    if (!s || el.hidden) return;
    const job = this.hooks.owes(s.agent.code), ai = s.agent.kind === "ai", keys = !matchMedia("(pointer: coarse)").matches;
    set(el, `<header class="st-${s.status}"><b style="color:${esc(s.agent.color)}">${esc(s.agent.name)}</b><small>${esc(t(s.agent.title))}</small><span class="pill">${esc(STATUS_LABEL[s.status])}</span></header>
      <p>${esc(job ? t("Working on what you asked: {0}", job) : s.statusText)}</p>${!job && s.last && s.last.summary !== s.statusText ? `<p class="last">${esc(t("Latest: {0}", s.last.summary))}</p>` : ""}
      <div>${ai ? `<button data-open="talk" class="go">${t("Talk or give a job")}${keys ? " <kbd>E</kbd>" : ""}</button>` : ""}<button data-open="work">${t("See their work")}</button></div>`);
  }
}

function set(el: HTMLElement, html: string) { if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } }
