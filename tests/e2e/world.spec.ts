import { expect, test, type Page } from "@playwright/test";
import { CRM_APP, LIVE, fakeCrm, watchErrors } from "./fake-crm";

const phone = (p: Page) => (p.viewportSize()?.width ?? 1440) < 760;

/** Open the world and dismiss the sign-in prompt, staying on the demo. */
async function openDemo(page: Page, query = "") {
  await page.goto("/" + query);
  await page.locator("#login-demo").click();
  await expect(page.locator("#mode")).toHaveText("DEMO");
  await expect(page.locator("#roster .card").first()).toBeVisible();
}

async function signIn(page: Page, password = "pw") {
  await expect(page.locator("#login")).toBeVisible();
  await page.fill("input[name=email]", "marvin@example.test");
  await page.fill("input[name=password]", password);
  await page.locator("#login-form button[type=submit]").click();
}

const roster = (page: Page) => page.locator("#roster .card").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.code));

test.beforeEach(async ({ page }) => {
  await page.route("https://api.github.com/**", (r) => r.fulfill({ json: [] }));
});

test.describe("demo mode (signed out)", () => {
  test("agency office: roster, KPIs, 3D scene, no errors", async ({ page }) => {
    const errors = watchErrors(page);
    await openDemo(page);
    expect(await page.locator("#scene canvas").count()).toBe(1);
    await expect(page.locator("#office-name")).toHaveText("Marvz Studio");
    const codes = await roster(page);
    expect(codes).toEqual(expect.arrayContaining(["top_g", "hunter", "jordan", "quinn", "dana", "claude", "marvin", "letty"]));
    expect(codes.some((c) => c?.startsWith("gig_"))).toBe(false);
    const labels = await page.locator("#kpis .kpi small").allInnerTexts();
    expect(labels.map((l) => l.toLowerCase())).toEqual(["working now", "actions today", "open pipeline", "mrr", "win rate", "capacity", "needs marvin"]);
    // the live feed is filled (it is hidden on phones by design)
    expect(await page.locator("#feed li").count()).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("switching to the Job Hunting Office shows only the gigs team", async ({ page }) => {
    const errors = watchErrors(page);
    await openDemo(page);
    await page.locator("#office-btn").click();
    await expect(page.locator("#office-menu [data-office]")).toHaveCount(2);
    await page.locator('#office-menu [data-office="gigs"]').click();
    await page.locator("#login-demo").click();
    await expect(page.locator("#office-name")).toHaveText("Job Hunting Office");
    await expect(page).toHaveURL(/office=gigs/);
    await expect.poll(() => roster(page)).toEqual(["gig_lead", "gig_scout", "gig_qualifier", "gig_bidder", "marvin", "letty"]);
    const labels = await page.locator("#kpis .kpi small").allInnerTexts();
    expect(labels.map((l) => l.toLowerCase())).toEqual(["working now", "actions today", "open gigs", "applied", "won", "win rate", "needs marvin"]);
    // and back again: the agency squad returns, the gig agents leave
    await page.locator("#office-btn").click();
    await page.locator('#office-menu [data-office="agency"]').click();
    await page.locator("#login-demo").click();
    await expect.poll(async () => (await roster(page)).includes("hunter")).toBe(true);
    expect((await roster(page)).some((c) => c?.startsWith("gig_"))).toBe(false);
    expect(errors).toEqual([]);
  });

  test("CRM view (agency) mirrors the CRM's overview and links every number to the CRM", async ({ page }) => {
    await openDemo(page);
    await page.locator("#stats-btn").click();
    const panel = page.locator("#stats");
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/view=stats/);
    await expect(panel.locator("h2")).toHaveText("Overview");
    await expect(panel.locator(".tile")).toHaveCount(5);
    await expect(panel.locator(".tile small")).toHaveText(["MRR · care plans", "Open pipeline", "Win rate", "Squad throughput", "Capacity"]);
    // the tiles agree with the top bar
    const kpi = async (label: string) => page.locator("#kpis .kpi", { hasText: label }).locator("b").innerText();
    await expect(panel.locator(".tile", { hasText: "Win rate" }).locator("b")).toHaveText(await kpi("Win rate"));
    await expect(panel.locator(".tile", { hasText: "Capacity" }).locator("b")).toHaveText(await kpi("Capacity"));
    // links go to the matching CRM pages
    await expect(panel.locator(".tile", { hasText: "Open pipeline" })).toHaveAttribute("href", `${CRM_APP}/deals`);
    await expect(panel.locator(".funnel a").first()).toHaveAttribute("href", `${CRM_APP}/pipeline?stage=held`);
    await expect(panel.locator(".inbox li").first()).toBeVisible();
    await expect(panel.locator('header a.crm')).toHaveAttribute("href", `${CRM_APP}/`);
    // an agent row flies to that agent and opens its panel
    await panel.locator('.workload [data-agent="jordan"]').click();
    await expect(panel).toBeHidden();
    await expect(page.locator("#detail h2")).toHaveText("Jordan");
    await expect(page).toHaveURL(/agent=jordan/);
  });

  test("CRM view (gigs) mirrors the CRM's Gigs page", async ({ page }) => {
    await openDemo(page, "?office=gigs&view=stats");
    const panel = page.locator("#stats");
    await expect(panel).toBeVisible();
    await expect(panel.locator("h2")).toHaveText("Gig pipeline");
    await expect(panel.locator(".tile small")).toHaveText(["Open gigs", "Awaiting Marvin", "Applied", "Won", "Team throughput"]);
    await expect(panel.locator(".funnel li")).toHaveCount(7);
    await expect(panel.locator(".tile").first()).toHaveAttribute("href", `${CRM_APP}/gigs`);
    await expect(panel.locator(".workload [data-agent]")).toHaveCount(4);
    await panel.locator(".x").click();
    await expect(panel).toBeHidden();
    await expect(page).not.toHaveURL(/view=stats/);
  });

  test("deep links from the CRM open the right office and agent", async ({ page }) => {
    await openDemo(page, "?office=gigs&agent=gig_scout");
    await expect(page.locator("#office-name")).toHaveText("Job Hunting Office");
    await expect(page.locator("#detail")).toHaveClass(/open/);
    await expect(page.locator("#detail h2")).toHaveText("Scout");
    await expect(page.locator("#detail a.crm")).toHaveAttribute("href", `${CRM_APP}/gigs?agent=gig_scout`);

    await openDemo(page, "?office=marvz&agent=hunter"); // the agency office's old id still works
    await expect(page.locator("#office-name")).toHaveText("Marvz Studio");
    await expect(page.locator("#detail h2")).toHaveText("Hunter");
    await expect(page.locator("#detail a.crm")).toHaveAttribute("href", `${CRM_APP}/activity?agent=hunter`);
  });

  test("clicking a roster card opens the agent and Escape closes it", async ({ page }) => {
    await openDemo(page);
    await page.locator('#roster .card[data-code="dana"]').click();
    await expect(page.locator("#detail h2")).toHaveText("Dana");
    await expect(page.locator("#detail h3").first()).toHaveText("Results");
    await page.keyboard.press("Escape");
    await expect(page.locator("#detail")).not.toHaveClass(/open/);
  });
});

test.describe("live mode (signed in, against a fake CRM)", () => {
  test("owner sees the agency with the CRM's numbers; queries are team-scoped and valid", async ({ page }) => {
    const errors = watchErrors(page);
    const crm = await fakeCrm(page, { account: "owner" });
    await page.goto("/?office=agency");
    await signIn(page);
    await expect(page.locator("#mode")).toHaveText("LIVE");
    // roster: agency + owners (+ Claude), never the gig agents even though an owner can read them
    await expect.poll(() => roster(page)).toEqual(["top_g", "hunter", "jordan", "quinn", "dana", "claude", "marvin", "letty"]);
    const kpi = (label: string) => page.locator("#kpis .kpi", { hasText: label }).locator("b");
    await expect(kpi("Open pipeline")).toHaveText("$3.5k");   // draft + quoted + proposed
    await expect(kpi("MRR")).toHaveText("$150");              // only plans past their included months
    await expect(kpi("Win rate")).toHaveText("67%");          // 2 signed / 3 decided
    await expect(kpi("Capacity")).toHaveText("1/3");          // catalogue_terms capacity
    await expect(kpi("Needs Marvin")).toHaveText("2");        // 1 batch + 1 escalation with_marvin
    await expect(page.locator("#feed")).toContainText("LIVE-E2E Created lead");
    await expect(page.locator("#feed")).not.toContainText("GIG-31");

    const esc = crm.requests.find((u) => u.pathname.endsWith("/escalations"))!;
    expect(esc.search).not.toContain("with_letty");
    expect(esc.searchParams.get("status")).toBe("not.in.(resolved,dismissed)");
    const act = crm.requests.filter((u) => u.pathname.endsWith("/activity_log"));
    expect(act.every((u) => u.searchParams.get("team") === "eq.agency")).toBe(true);
    expect(crm.requests.some((u) => u.pathname.endsWith("/gigs"))).toBe(false);

    // Marvin waits on the batch and the escalation
    await page.locator('#roster .card[data-code="marvin"]').click();
    await expect(page.locator("#detail .now .pill")).toHaveText("Waiting on you");
    await expect(page.locator("#detail .next")).toContainText("E-41");
    expect(errors).toEqual([]);
  });

  test("the same sign-in opens the Job Hunting Office with its own data", async ({ page }) => {
    const crm = await fakeCrm(page, { account: "owner" });
    await page.goto("/?office=agency");
    await signIn(page);
    await expect(page.locator("#mode")).toHaveText("LIVE");
    await page.locator("#office-btn").click();
    await page.locator('#office-menu [data-office="gigs"]').click();
    await expect(page.locator("#mode")).toHaveText("LIVE");
    await expect(page.locator("#login")).toBeHidden(); // no second sign-in
    await expect.poll(() => roster(page)).toEqual(["gig_lead", "gig_scout", "gig_qualifier", "gig_bidder", "marvin", "letty"]);
    const kpi = (label: string) => page.locator("#kpis .kpi", { hasText: label }).locator("b");
    await expect(kpi("Open gigs")).toHaveText("2");
    await expect(kpi("Won")).toHaveText("1 · $1.1k");
    await expect(kpi("Win rate")).toHaveText("50%");
    await expect(kpi("Needs Marvin")).toHaveText("1");
    await expect(page.locator("#feed")).toContainText("GIG-31");
    await expect(page.locator("#feed")).not.toContainText("SQ-901");
    const act = crm.requests.filter((u) => u.pathname.endsWith("/activity_log"));
    expect(act.some((u) => u.searchParams.get("team") === "eq.gigs")).toBe(true);
    await page.locator("#stats-btn").click();
    await expect(page.locator("#stats .inbox")).toContainText("GIG-32 · LIVE-E2E Voice agent");
  });

  test("realtime: a new row from this team appears live, another team's is ignored", async ({ page }) => {
    const crm = await fakeCrm(page, { account: "owner" });
    await page.goto("/?office=agency");
    await signIn(page);
    await expect(page.locator("#note")).toHaveText(/Streaming from Squad CRM/, { timeout: 15_000 }).catch(() => undefined);
    await expect.poll(async () => (await page.locator("#mode").innerText()) === "LIVE").toBe(true);
    // wait for the channel to be joined before pushing
    await expect.poll(() => page.evaluate(() => document.querySelector("#note")?.textContent ?? "")).toContain("Streaming");
    await crm.push({ id: 9999, agent_code: "gig_scout", action: "create_gig", entity_type: "gig", summary: "OTHER-TEAM row", created_at: new Date().toISOString(), payload: {}, team: "gigs" });
    await crm.push({ id: 9998, agent_code: "quinn", action: "log_reply", entity_type: "lead", summary: "REALTIME-E2E reply logged", created_at: new Date().toISOString(), payload: {}, team: "agency" });
    await expect(page.locator("#feed")).toContainText("REALTIME-E2E reply logged");
    await expect(page.locator("#feed")).not.toContainText("OTHER-TEAM row");
    await expect(page.locator('#roster .card[data-code="quinn"] .pill')).toHaveText("Working now");
  });

  test("a gigs-team login sees only the Job Hunting Office's data", async ({ page }) => {
    await fakeCrm(page, { account: "gigs" });
    await page.goto("/?office=gigs");
    await signIn(page);
    await expect(page.locator("#mode")).toHaveText("LIVE");
    await expect.poll(() => roster(page)).toEqual(["gig_lead", "gig_scout", "gig_qualifier", "gig_bidder", "marvin", "letty"]);
    // the agency office has nothing for this account, so it falls back to labelled sample data
    await page.locator("#office-btn").click();
    await page.locator('#office-menu [data-office="agency"]').click();
    await expect(page.locator("#mode")).toHaveText("DEMO");
    await expect(page.locator("#note")).toContainText("can't see the agency squad");
  });

  test("wrong password shows the CRM's error and keeps the demo", async ({ page }) => {
    await fakeCrm(page, { password: "right" });
    await page.goto("/");
    await signIn(page, "wrong");
    await expect(page.locator("#login-err")).toContainText("Invalid login credentials");
    await page.locator("#login-demo").click();
    await expect(page.locator("#mode")).toHaveText("DEMO");
  });

  test("sign out returns to sample data", async ({ page }) => {
    await fakeCrm(page, { account: "owner" });
    await page.goto("/");
    await signIn(page);
    await expect(page.locator("#mode")).toHaveText("LIVE");
    await page.locator("#auth").click();
    await expect(page.locator("#mode")).toHaveText("DEMO");
  });
});

test("phone layout: roster strip, CRM view fits the screen", async ({ page }) => {
  test.skip(!phone(page), "phone only");
  await openDemo(page);
  const strip = await page.locator(".panel").boundingBox();
  const vp = page.viewportSize()!;
  expect(strip!.y).toBeGreaterThan(vp.height / 2);
  await page.locator("#stats-btn").click();
  const box = await page.locator("#stats").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
  await expect(page.locator("#stats .tile")).toHaveCount(5);
});
