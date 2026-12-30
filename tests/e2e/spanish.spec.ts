import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ES } from "../../src/es";
import { CRM_APP, watchErrors } from "./fake-crm";

test.beforeEach(async ({ page }) => { await page.route("https://api.github.com/**", (r) => r.fulfill({ json: [] })); });

test("every text in the code and the page has a Spanish translation", () => {
  const keys = ["ask", "data", "main", "roam", "stats", "world"].flatMap((f) =>
    [...readFileSync(`src/${f}.ts`, "utf8").matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]) as string));
  keys.push("Sideways", "Upright");
  const verbs = readFileSync("src/data.ts", "utf8").split("ACTION_VERB: Record")[1].split("};")[0];
  keys.push(...[...verbs.matchAll(/: "([^"]+)"/g)].map((m) => m[1]));
  const ask = readFileSync("src/ask.ts", "utf8"), lists = ask.slice(ask.indexOf("const FIRST"), ask.indexOf("const JOB"));
  keys.push(...[...lists.matchAll(/: "([^"]+)"/g)].map((m) => m[1]));
  const html = readFileSync("index.html", "utf8").split("<body>")[1];
  keys.push(...[...html.matchAll(/>([^<>]*[A-Za-z]{2}[^<>]*)</g)].map((m) => m[1].trim()), ...[...html.matchAll(/(?:title|aria-label)="([^"]+)"/g)].map((m) => m[1]));
  expect(keys.length).toBeGreaterThan(200);
  expect(keys.filter((k) => !Object.hasOwn(ES, k) && !["Squad World"].includes(k))).toEqual([]);
  // the same values are used in both languages
  const slots = (s: string) => [...new Set(s.match(/\{\d+\b/g))].sort();
  for (const [en, es] of Object.entries(ES)) expect(slots(es), en).toEqual(slots(en));
});

test("the switch turns the world Spanish and back, and stays", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?office=gigs");
  await page.locator("#login .lang", { hasText: "Español" }).click();
  await expect(page.locator("#login-title")).toHaveText("Entrar a Oficina de trabajos");
  await page.locator("#login-demo").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page).not.toHaveURL(/lang=/);
  await expect(page.locator("#kpis .kpi small").first()).toHaveText("Trabajando");
  await expect(page.locator('#roster [data-code="gig_scout"] .who small')).toHaveText("Busca trabajos");
  await page.locator("#stats-btn").click();
  await expect(page.locator("#stats h2")).toHaveText("Embudo de trabajos");
  await expect(page.locator("#stats a.crm")).toHaveAttribute("href", `${CRM_APP}/gigs?lang=es`);
  await page.locator("#stats .x").click();
  await page.reload();
  await page.locator("#login-demo").click();
  await expect(page.locator("#walk-btn")).toHaveText("Recorrer la plaza");
  // the whole top bar fits, phones included
  const auth = (await page.locator("#auth").boundingBox())!;
  expect(auth.x + auth.width).toBeLessThanOrEqual(page.viewportSize()!.width - 12);
  await page.locator(".top .lang").click();
  await page.locator("#login-demo").click();
  await expect(page.locator("#walk-btn")).toHaveText("Walk the plaza");
  expect(errors).toEqual([]);
});

test("a CRM link sets the language", async ({ page }) => {
  await page.goto("/?office=agency&agent=hunter&lang=es");
  await page.locator("#login-demo").click();
  await expect(page.locator("#detail h2")).toHaveText("Hunter");
  await expect(page.locator("#detail-body h3").first()).toHaveText("Resultados");
});

test.describe("a Spanish browser", () => {
  test.use({ locale: "es-BO" });
  test("starts in Spanish", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#login-form button[type=submit]")).toHaveText("Entrar");
  });
});
