import { expect, test, type Page } from "@playwright/test";

const phone = (p: Page) => (p.viewportSize()?.width ?? 1440) < 760;
const me = (p: Page) => p.evaluate(() => (window as any).squadWorld.whereabouts().find((w: any) => w.me));
const camera = (p: Page) => p.evaluate(() => (window as any).squadWorld.rig.yaw as number);

test.beforeEach(async ({ page }) => { await page.route("https://api.github.com/**", (r) => r.fulfill({ json: [] })); });

test("a phone with its rotation locked can still turn the plaza sideways", async ({ page }) => {
  test.skip(!phone(page), "phones only");
  await page.addInitScript(() => { delete (Element.prototype as any).requestFullscreen; }); // as on an iPhone
  const { width: W, height: H } = page.viewportSize()!;
  await page.goto("/?office=agency&view=walk");
  await page.locator("#login-demo").tap();
  await expect(page.locator("#walk")).toBeVisible();
  await page.locator("#turn-btn").tap();
  await expect(page.locator("html")).toHaveAttribute("data-size", "land");
  const canvas = (await page.locator("#scene canvas").boundingBox())!;
  expect([Math.round(canvas.width), Math.round(canvas.height)]).toEqual([W, H]); // fills the screen
  expect(await page.locator("#scene").evaluate((e) => e.clientWidth > e.clientHeight)).toBe(true);

  // "Down" on the stick is now to the left of the upright phone; pushing there walks towards you.
  const touch = async (type: string, x: number, y: number) => page.locator("#walk-stick").dispatchEvent(type, { pointerId: 9, pointerType: "touch", clientX: x, clientY: y, isPrimary: true, bubbles: true });
  const pad = (await page.locator("#walk-stick").boundingBox())!, cx = pad.x + pad.width / 2, cy = pad.y + pad.height / 2;
  const from = await me(page);
  await page.evaluate(() => { HTMLElement.prototype.setPointerCapture = () => {}; });
  await touch("pointerdown", cx, cy); await touch("pointermove", cx - 45, cy);
  const knob = await page.locator("#walk-stick i").evaluate((e) => e.style.transform);
  expect(knob).toMatch(/translate\(-?0(\.\d+)?(e-\d+)?px, 3\d(\.\d+)?px\)/);
  await expect.poll(async () => { const p = await me(page); return Math.hypot(p.x - from.x, p.z - from.z); }).toBeGreaterThan(0.5);
  await touch("pointerup", cx, cy);

  // dragging along the long side looks around
  const yaw = await camera(page), scene = page.locator(".labels");
  for (const [n, y] of [["pointerdown", H * 0.6], ["pointermove", H * 0.75], ["pointerup", H * 0.75]] as const) await scene.dispatchEvent(n, { pointerId: 4, pointerType: "touch", clientX: W * 0.6, clientY: y, bubbles: true });
  expect(Math.abs((await camera(page)) - yaw)).toBeGreaterThan(0.3);

  await page.locator("#turn-btn").tap();
  await expect(page.locator("html")).toHaveAttribute("data-size", "phone");
});

test("a phone held sideways gets the wide layout, with everything on screen", async ({ page }) => {
  test.skip(!phone(page), "phones only");
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/?office=agency");
  await page.locator("#login-demo").tap();
  await expect(page.locator("html")).toHaveAttribute("data-size", "land");
  await expect(page.locator("#turn-btn")).toBeHidden();
  for (const s of [".top", ".panel", "#walk-btn", "#auth"]) {
    const b = (await page.locator(s).first().boundingBox())!;
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= 844 && b.y + b.height <= 390, s).toBe(true);
  }
  await page.locator("#roster .card").first().tap();
  await expect(page.locator("#detail")).toHaveClass(/open/);
  await page.waitForTimeout(500);
  const d = (await page.locator("#detail").boundingBox())!;
  expect(d.width).toBeLessThan(844 * 0.5);
});
