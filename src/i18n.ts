/**
 * English and Spanish. The English text is the key (as in Squad CRM), so a text without a translation still reads
 * correctly. The language is fixed while the page is open; the switch saves the choice and reloads.
 */
import { ES } from "./es";

export type Lang = "en" | "es";
const STORE = "squad-world-lang";
const isLang = (v: unknown): v is Lang => v === "en" || v === "es";

function saved(): Lang | null {
  const asked = new URLSearchParams(location.search).get("lang");
  try {
    if (isLang(asked)) localStorage.setItem(STORE, asked);
    const v = asked ?? localStorage.getItem(STORE);
    return isLang(v) ? v : null;
  } catch { return isLang(asked) ? asked : null; }
}
/** What this visitor picked here or arrived with from the CRM (null: never picked, so the browser's language). */
export const chosen = saved();
export const lang: Lang = chosen ?? navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).find(isLang) ?? "en";
/** For dates and times: English keeps the browser's own habits. */
export const LOCALE = lang === "es" ? "es" : undefined;

/** "{0} leads" takes values in order; "{1|s}" writes "s" only when value 1 is there (plurals). */
export function t(text: string, ...args: (string | number | boolean | null | undefined)[]) {
  return ((lang === "es" && Object.hasOwn(ES, text) && ES[text]) || text).replace(/\{(\d+)(?:\|([^}]*))?\}/g, (_, i, word) => {
    const v = args[Number(i)];
    if (word != null) return v ? word : "";
    return v == null || typeof v === "boolean" ? "" : String(v);
  });
}

/** Translates the fixed texts of index.html and wires the language buttons. */
export function translatePage() {
  document.documentElement.lang = lang;
  if (lang === "es") {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode, s = n.nodeValue!.trim(); if (s) n.nodeValue = n.nodeValue!.replace(s, () => t(s)); }
    for (const a of ["title", "aria-label"]) document.querySelectorAll(`[${a}]`).forEach((el) => el.setAttribute(a, t(el.getAttribute(a)!)));
  }
  const other: Lang = lang === "es" ? "en" : "es", name = other === "es" ? "Español" : "English";
  document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((b) => {
    b.lang = other; b.title = name; b.setAttribute("aria-label", name);
    b.textContent = b.dataset.lang === "short" ? other.toUpperCase() : name;
    b.addEventListener("click", () => {
      try { localStorage.setItem(STORE, other); } catch { /* private window: the address carries it */ }
      const u = new URL(location.href); u.searchParams.set("lang", other); location.replace(u);
    });
  });
}
