import { expect, test, type Page } from "@playwright/test";
import { CRM_APP, LIVE, fakeCrm, watchErrors } from "./fake-crm";

const phone = (p: Page) => (p.viewportSize()?.width ?? 1440) < 760;

/** Open the world and dismiss the sign-in prompt, staying on the demo. */
async function openDemo(page: Page, query = "") {
  await page.goto("/" + query);
  await page.locator("#login-demo").click();
  await expect(page.locator("#mode")).toHaveText("DEMO");
  await expect(page.locator(query.includes("view=walk") ? "#walk" : "#roster .card >> nth=0")).toBeVisible();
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

test.describe("prompting an agent from the world", () => {
  async function open(page: Page, agent: string, opts: Parameters<typeof fakeCrm>[1] = {}, office = "agency") {
    const crm = await fakeCrm(page, opts);
    await page.goto(`/?office=${office}`);
    await signIn(page);
    await expect(page.locator("#mode")).toHaveText("LIVE");
    await page.locator(`#roster .card[data-code="${agent}"]`).click();
    return crm;
  }
  const doing = (page: Page, code: string) => page.evaluate((c) => (window as unknown as { squadWorld: import("../../src/world").World }).squadWorld.whereabouts().find((a) => a.code === c)!, code);

  test("an owner asks with a connected key; the robot thinks, then answers", async ({ page }) => {
    const errors = watchErrors(page);
    const crm = await open(page, "hunter");
    await expect(page.locator("#ask-via")).toHaveValue("k1");
    await expect(page.locator("#ask-connect")).toHaveAttribute("href", `${CRM_APP}/connections`);
    await expect(page.locator("#ask button[type=submit]")).toBeDisabled();
    await page.fill("#ask-text", "Who should we call first?");
    await page.keyboard.press("Enter");
    await expect(page.locator("#chat .me")).toHaveText("Who should we call first?");
    await expect(page.locator("#chat .reply")).toContainText("Hunter is thinking");
    await expect(page.locator("#ask-text")).toHaveValue("");
    expect(crm.asked).toEqual([{ p_agent: "hunter", p_prompt: "Who should we call first?", p_route: "ai", p_connection: "k1", p_source: "world" }]);
    await expect.poll(() => crm.runs).toEqual([{ action: "run", prompt: "q1" }]);
    await expect.poll(async () => (await doing(page, "hunter")).pose).toBe("think");
    await expect(page.locator(".bubble.show", { hasText: "Thinking" })).toHaveCount(1);

    crm.answer({ status: "done", answer: "Call **Panadería Test** <img src=x onerror=alert(1)>\n```\nSQ-901\n```", model: "test-model" });
    await expect(page.locator("#chat .reply strong")).toHaveText("Panadería Test");
    await expect(page.locator("#chat .reply pre")).toHaveText("SQ-901");
    await expect(page.locator("#chat .reply")).toContainText("<img src=x"); // shown as text, never run
    await expect(page.locator(".bubble.show", { hasText: "Call Panadería Test" })).toHaveCount(1);
    await expect.poll(async () => (await doing(page, "hunter")).pose).not.toBe("think");
    // the panel's own refresh must not disturb the conversation
    await page.locator('#tabs [data-tab="work"]').click();
    await expect(page.locator("#detail-body h3").first()).toHaveText("Results");
    await page.locator('#tabs [data-tab="chat"]').click();
    await expect(page.locator("#chat .me")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("a paid plan waits for its bridge, team chat reaches the bot itself, and failures say why", async ({ page }) => {
    const crm = await open(page, "gig_scout", {
      runError: "Your key was refused.",
      connections: [
        { id: "off", kind: "plan", label: "Laptop plan", model: null, is_default: true, bridge_seen_at: new Date(Date.now() - 3600_000).toISOString() },
        { id: "on", kind: "plan", label: "Claude plan", model: null, is_default: false, bridge_seen_at: new Date().toISOString() },
        { id: "key", kind: "api_key", label: "Key", model: "m", is_default: false, bridge_seen_at: null },
      ],
    }, "gigs");
    const via = page.locator("#ask-via");
    await expect(via).toHaveValue("on"); // the default's bridge is off, so the first one that works
    await expect(via.locator('option[value="off"]')).toBeDisabled();
    await page.fill("#ask-text", "One"); await page.keyboard.press("Enter");
    await expect(page.locator("#chat .me")).toHaveCount(1);
    expect(crm.runs).toEqual([]);
    await via.selectOption("chat");
    await page.fill("#ask-text", "Two"); await page.keyboard.press("Enter");
    await expect(page.locator("#chat .reply").last()).toContainText("Posted in team chat");
    expect(crm.asked[1]).toMatchObject({ p_route: "chat", p_connection: null });
    await via.selectOption("key");
    await page.fill("#ask-text", "Three"); await page.keyboard.press("Enter");
    await expect(page.locator("#chat .reply.bad")).toContainText("Your key was refused.");
  });

  test("only the owners get the composer, and people are not prompted", async ({ page }) => {
    await open(page, "jordan", { account: "agency" });
    await expect(page.locator("#detail h2")).toHaveText("Jordan");
    await expect(page.locator("#ask")).toBeHidden();
    await expect(page.locator("#tabs")).toBeHidden();
    await page.locator('#roster .card[data-code="marvin"]').click();
    await expect(page.locator("#detail h2")).toHaveText("Marvin");
    await expect(page.locator("#ask")).toBeHidden();
  });

  test("before the CRM update is live the chat says so instead of failing", async ({ page }) => {
    await open(page, "hunter", { noAsk: true });
    await page.locator('#tabs [data-tab="chat"]').click();
    await expect(page.locator("#chat")).toContainText("isn't switched on in the CRM yet");
    await expect(page.locator("#ask")).toBeHidden();
  });

  test("signed out, the panel offers to sign in", async ({ page }) => {
    await openDemo(page, "?agent=hunter");
    await expect(page.locator("#ask")).toBeHidden();
    await page.locator("#ask-signin").click();
    await expect(page.locator("#login")).toBeVisible();
  });
});

test("free robots roam the plaza, busy ones stay at work, and they keep out of each other's way", async ({ page }) => {
  await openDemo(page);
  const r = await page.evaluate(() => {
    const w = (window as unknown as { squadWorld: import("../../src/world").World }).squadWorld;
    const seen: Record<string, { walked: number; doing: string[] }> = {};
    let now = performance.now(), before = w.whereabouts(), close = 0;
    const steps = 15 * 60 * 20; // a quarter of an hour, 20 steps a second
    for (let i = 0; i < steps; i++) {
      w.step(0.05, now += 50);
      const all = w.whereabouts();
      all.forEach((a, k) => {
        const s = seen[a.code] ??= { walked: 0, doing: [] };
        s.walked += Math.hypot(a.x - before[k].x, a.z - before[k].z);
        if (!s.doing.includes(a.doing)) s.doing.push(a.doing);
        for (const b of all.slice(k + 1)) if (Math.hypot(a.x - b.x, a.z - b.z) < 0.4) close++;
      });
      before = all;
    }
    return { seen, close, steps };
  });
  for (const code of ["top_g", "letty", "claude"]) { // idle in the sample data
    expect(r.seen[code].walked, code).toBeGreaterThan(150);
    expect(r.seen[code].doing.length, code).toBeGreaterThan(2);
  }
  for (const code of ["marvin", "dana"]) expect(r.seen[code].doing, code).toEqual(["desk"]); // waiting / needs help: they only leave to deliver something
  expect(r.close / r.steps).toBeLessThan(0.02);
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

test.describe("walking the plaza yourself", () => {
  type W = { squadWorld: import("../../src/world").World };
  const me = (page: Page) => page.evaluate(() => (window as unknown as W).squadWorld.whereabouts().find((a) => a.me) ?? null);
  /** Stand on the open walk facing the cathedral, wherever the stroll had taken you. */
  const stand = (page: Page) => page.evaluate(() => {
    const w = (window as unknown as { squadWorld: { me: { bot: { position: { set(x: number, y: number, z: number): void }; rotation: { y: number } } }; rig: { yaw: number } } }).squadWorld;
    w.me.bot.position.set(0, 0, 13); w.me.bot.rotation.y = w.rig.yaw = 0;
  });
  /** Let `s` seconds of plaza life go by at once. */
  const live = (page: Page, s: number) => page.evaluate((n) => { const w = (window as unknown as W).squadWorld; let t = performance.now(); for (let i = 0; i < n * 20; i++) w.step(0.05, t += 50); }, s);

  test("keys walk you around, Escape goes back to watching", async ({ page }) => {
    test.skip(phone(page), "keyboard");
    const errors = watchErrors(page);
    await openDemo(page);
    await page.locator("#walk-btn").click();
    await expect(page.locator("#walk")).toBeVisible();
    await expect(page.locator(".panel")).toBeHidden();
    await expect(page).toHaveURL(/view=walk/);
    await stand(page);
    const a = (await me(page))!;
    expect(a.code).toBe("letty");
    await page.keyboard.down("s"); await live(page, 2); await page.keyboard.up("s");
    const b = (await me(page))!;
    expect(b.z - a.z).toBeGreaterThan(3);
    await live(page, 1);
    const c = (await me(page))!; await live(page, 1);
    expect(Math.hypot((await me(page))!.x - c.x, (await me(page))!.z - c.z)).toBeLessThan(0.05); // you stay put when you let go
    await page.keyboard.press("Escape");
    await expect(page.locator("#walk")).toBeHidden();
    await expect(page.locator(".panel")).toBeVisible();
    expect(await me(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  test("you can go anywhere on the square but not through things or out of it", async ({ page }) => {
    await openDemo(page, "?view=walk");
    const far = await page.evaluate(async () => {
      const w = (window as unknown as W).squadWorld; await w.ready;
      let t = performance.now(), max = { x: 0, z0: 0, z1: 0 }, into = 0, walked = 0, garden = 0;
      const nav = (w as unknown as { scenery: { nav: { solids: { x: number; z: number; hw: number; round: boolean }[] } } }).scenery.nav, round = nav.solids.filter((s) => s.round);
      let last = w.whereabouts().find((a) => a.me)!;
      for (let k = 0; k < 160; k++) {
        const a = (k * 2.39996) % 6.283; w.drive(Math.cos(a), Math.sin(a), true);
        for (let i = 0; i < 120; i++) {
          w.step(0.05, t += 50);
          const p = w.whereabouts().find((q) => q.me)!; walked += Math.hypot(p.x - last.x, p.z - last.z); last = p; if (!p.free) garden++;
          max = { x: Math.max(max.x, Math.abs(p.x)), z0: Math.min(max.z0, p.z), z1: Math.max(max.z1, p.z) };
          if (round.some((s) => Math.hypot(p.x - s.x, p.z - s.z) < s.hw)) into++;
        }
      }
      return { max, into, walked, garden, solids: round.length };
    });
    expect(far.solids).toBeGreaterThan(20);
    expect(far.walked).toBeGreaterThan(800);
    expect(far.garden).toBeGreaterThan(50); // off the paths too
    expect(far.into).toBe(0);
    expect(far.max.x).toBeLessThan(36); expect(far.max.z0).toBeGreaterThan(-37.6); expect(far.max.z1).toBeLessThan(36);
  });

  test("walk up to an agent, see what it is on, and give it a job", async ({ page }) => {
    const errors = watchErrors(page);
    const crm = await fakeCrm(page);
    await page.goto("/?office=agency&view=walk");
    await signIn(page);
    await expect(page.locator("#mode")).toHaveText("LIVE");
    await expect.poll(async () => (await me(page))?.code).toBe("letty");
    await page.locator('#walk-team [data-go="hunter"]').click(); // sends you over, panel open
    await expect(page.locator("#detail h2")).toHaveText("Hunter");
    await live(page, 25);
    const gap = await page.evaluate(() => { const l = (window as unknown as W).squadWorld.whereabouts(), a = l.find((x) => x.me)!, b = l.find((x) => x.code === "hunter")!; return Math.hypot(a.x - b.x, a.z - b.z); });
    expect(gap).toBeLessThan(2.4);
    await page.locator("#detail .x").click();
    await expect(page.locator("#walk-near")).toContainText("Hunter");
    await expect(page.locator("#walk-near")).toContainText("LIVE-E2E Created lead");
    if (phone(page)) await page.locator('#walk-near [data-open="talk"]').click(); else await page.keyboard.press("e");
    await expect(page.locator("#walk-near")).toBeHidden();
    await page.locator('#ask-kind [data-kind="job"]').click();
    await expect(page.locator("#ask-hint")).toContainText("does its part of the work in the CRM");
    const still = (await me(page))!;
    await page.locator("#ask-text").pressSequentially("Add wasd leads"); // letters go in the box, not to your feet
    await live(page, 1);
    expect(Math.hypot((await me(page))!.x - still.x, (await me(page))!.z - still.z)).toBeLessThan(0.3);
    await page.keyboard.press("Enter");
    await expect(page.locator("#chat .me .job")).toHaveText("Job");
    expect(crm.asked).toEqual([{ p_agent: "hunter", p_prompt: "Job: Add wasd leads", p_route: "ai", p_connection: "k1", p_source: "world" }]);
    await page.locator("#detail .x").click();
    await expect(page.locator("#walk-near")).toContainText("Working on what you asked: Add wasd leads");
    crm.answer({ status: "done", answer: "Here are the leads.", model: "test-model", actions: [{ tool: "find_leads", writes: false, ok: true },
      { tool: "create_lead", writes: true, ok: true, about: "SQ-9 Joe <b>" }, { tool: "create_lead", writes: true, ok: false, about: "Cafe Cruz", error: "excluded_region" }] });
    await expect(page.locator(".bubble.show", { hasText: "Here are the leads." })).toHaveCount(1);
    await page.locator('#walk-near [data-open="talk"]').click();
    await expect(page.locator(".did li")).toHaveText(["Added a lead · SQ-9 Joe <b>", "Added a lead · Cafe Cruz · Refused: in a region we don't work in"]);
    expect(errors).toEqual([]);
  });

  test("the thumb stick walks you on a phone", async ({ page }) => {
    test.skip(!phone(page), "phone only");
    await openDemo(page, "?view=walk");
    await stand(page);
    const a = (await me(page))!, box = (await page.locator("#walk-stick").boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 50); await live(page, 2);
    const b = (await me(page))!; await page.mouse.up();
    expect(b.z - a.z).toBeGreaterThan(3);
  });
});
