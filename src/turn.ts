/**
 * Which layout fits the screen (html[data-size]: phone, land = a phone on its side, or none), and turning the page
 * sideways on request. Many phones keep their rotation locked and iPhones let no page change that, so where the
 * browser can't turn the screen the page itself is drawn turned a quarter, and touches are mapped to match.
 */
const root = document.documentElement;
let wanted = false, paused = false;
/** The page is drawn turned right now. */
let drawn = false;

const portrait = () => innerHeight > innerWidth;

function layout() {
  if (!portrait() && !locked()) wanted = false; // the phone itself was turned: nothing left to do
  drawn = wanted && !paused && portrait();
  const w = drawn ? innerHeight : innerWidth, h = drawn ? innerWidth : innerHeight;
  root.dataset.size = h <= 520 && w > h ? "land" : w <= 760 ? "phone" : "";
  root.toggleAttribute("data-turned", drawn);
  root.toggleAttribute("data-sideways", wanted);
  root.style.setProperty("--w", `${innerWidth}px`); root.style.setProperty("--h", `${innerHeight}px`);
}
const locked = () => !!document.fullscreenElement;

/** Touch positions in the page's own directions, so everything that reads them works turned or not. */
for (const n of ["pointerdown", "pointermove", "pointerup", "pointercancel", "click"] as const) addEventListener(n, (e) => {
  if (!drawn) return;
  const x = e.clientY, y = innerWidth - e.clientX;
  for (const [k, value] of [["clientX", x], ["clientY", y], ["pageX", x], ["pageY", y]] as const) Object.defineProperty(e, k, { value });
}, true);

/** The middle of an element, in the same directions. */
export function centre(el: Element) {
  const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
  return drawn ? { x: y, y: innerWidth - x } : { x, y };
}

export async function turn() {
  wanted = !wanted;
  const screenTurn = screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> };
  if (!wanted) { if (locked()) await document.exitFullscreen().catch(() => {}); }
  else if (portrait() && root.requestFullscreen && screenTurn?.lock) { // Android turns the real screen
    try { await root.requestFullscreen(); await screenTurn.lock("landscape"); }
    catch { if (locked()) await document.exitFullscreen().catch(() => {}); }
  }
  dispatchEvent(new Event("resize"));
}

addEventListener("resize", layout);
document.addEventListener("fullscreenchange", () => { if (!locked() && !portrait()) wanted = false; dispatchEvent(new Event("resize")); });
// The keyboard always comes up the phone's own way, so the page turns back while you type.
const types = (t: EventTarget | null) => t instanceof HTMLElement && t.matches("input, textarea");
const pause = (on: boolean) => { if (paused !== on) { paused = on; if (wanted) dispatchEvent(new Event("resize")); } };
document.addEventListener("focusin", (e) => { if (types(e.target)) pause(true); });
document.addEventListener("focusout", () => setTimeout(() => { if (!types(document.activeElement)) pause(false); }, 150));
layout();
