import { expect, test } from "@playwright/test";

const path = "/engineering/snoop";
const canonical = "https://www.splitin.net" + path;

test.beforeEach(async ({ page, baseURL }) => {
  await page.route("**/*", route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
  );
});

test("the public tour, comparison and source links are rendered without JavaScript", async ({ request }) => {
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain(`rel="canonical" href="${canonical}"`);
  expect(html).toContain('id="studio"');
  expect(html).toContain('id="how-it-works"');
  expect(html).toContain("Keep the sound");
  expect(html).toContain("Edit the notes");
  expect(html.match(/data-get="" href="\/engineering\/snoop\/download"/g)).toHaveLength(3);
  expect(html).not.toContain("<dialog");
  expect(html).toContain('id="mac-release"');
  expect(html).toContain('id="mac-retry"');
  expect(html).toContain("https://github.com/splitintech/snoop#install-on-macos");
});

test("the automatic Studio tour keeps the selected view and full-size link together", async ({ page }) => {
  await page.goto(path);
  const active = page.locator('[data-view][aria-pressed="true"]');
  const toggle = page.locator(".tour-toggle");
  await page.locator(".showcase").scrollIntoViewIfNeeded();
  await expect(page.locator(".showcase.in-view")).toBeVisible();
  await expect(toggle).toHaveText("Pause tour");
  await expect(active).toHaveAttribute("data-view", "Studio");
  const studioHeight = () => page.locator("#studio").evaluate(el => el.getBoundingClientRect().height);
  const height = await studioHeight();
  for (const view of ["Instruments", "Tools", "Studio"]) {
    // Advance the actual progress animation without waiting for three full intervals.
    await active.evaluate(el => {
      const progress = el.getAnimations({ subtree: true }).find(
        animation => animation instanceof CSSAnimation && animation.animationName === "studio-progress",
      );
      if (!progress || progress.playState !== "running") throw new Error("Tour did not start");
      if (progress.effect?.getTiming().duration !== 3500) throw new Error("Unexpected tour speed");
      progress.finish();
    });
    await expect(active).toHaveAttribute("data-view", view);
    const image = page.locator('.screen img[aria-hidden="false"]');
    const url = `/engineering-assets/snoop/${view}.webp`;
    await expect(image).toHaveAttribute("src", url);
    await image.evaluate(img => (img as HTMLImageElement).decode());
    await expect(page.locator(".screen")).toHaveAttribute("href", url);
    expect(await studioHeight()).toBe(height);
  }
  await toggle.click();
  await expect(toggle).toHaveText("Play tour");
  await toggle.click();
  await expect(toggle).toHaveText("Pause tour");
  await page.locator('[data-view="Tools"]').focus();
  await page.keyboard.press("Enter");
  await expect(active).toHaveAttribute("data-view", "Tools");
  await expect(toggle).toHaveText("Play tour");
});

test("mobile navigation, manual selection and DMG download work with reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(path);
  await expect(page.locator(".tour-toggle")).toBeHidden();
  await page.locator(".menu").click();
  await page.locator('nav a[href="#how-it-works"]').click();
  await expect(page).toHaveURL(/#how-it-works$/);
  await page.locator('#how-it-works a[href="#workflow"]').click();
  await expect(page).toHaveURL(/#workflow$/);
  await page.locator('[data-view="Instruments"]').click();
  await expect(page.locator(".screen")).toHaveAttribute("href", /Instruments\.webp$/);
  await page.route("**/engineering/snoop/download", route => route.fulfill({
    headers: { "Content-Disposition": 'attachment; filename="Snoop_1.2.3_aarch64.dmg"' },
    contentType: "application/octet-stream", body: "download fixture",
  }));
  for (const button of await page.locator("[data-get]").all()) {
    const file = page.waitForEvent("download");
    await button.click();
    expect((await file).suggestedFilename()).toBe("Snoop_1.2.3_aarch64.dmg");
  }
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
});

test("seeking a pad keeps the note and audio playheads together", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(path);
  const deck = page.locator(".gear");
  const pads = deck.locator(".pads button");
  await expect(pads).toHaveCount(16);
  await pads.first().press("ArrowDown");
  await page.keyboard.press("Enter");
  const times = () => page.locator(".sweep").evaluateAll(nodes =>
    nodes.map(node => node.getAnimations()[0]?.currentTime));
  expect(new Set(await times())).toEqual(new Set([1000]));
  await pads.nth(9).click();
  expect(new Set(await times())).toEqual(new Set([2250]));
  await page.getByRole("button", { name: "Move note" }).click();
  await expect(page.getByRole("button", { name: "Reset note" })).toBeVisible();
});

test("only a matching stable DMG redirects to GitHub", async () => {
  const { snoopDownload } = await import("../src/download");
  const original = globalThis.fetch;
  const name = "Snoop_1.2.3_aarch64.dmg";
  const url = "https://github.com/splitintech/snoop/releases/download/v1.2.3/" + name;
  const release = { draft: false, prerelease: false, tag_name: "v1.2.3",
    assets: [{ name, state: "uploaded", size: 1, browser_download_url: url }] };
  try {
    globalThis.fetch = async () => Response.json(release);
    expect((await snoopDownload()).headers.get("Location")).toBe(url);
    for (const invalid of [{draft:true}, {prerelease:true}, {assets:[]}, {tag_name:"v1.2.4"}]) {
      globalThis.fetch = async () => Response.json({...release, ...invalid});
      expect((await snoopDownload()).headers.get("Location")).toBe(path + "#mac-release");
    }
    globalThis.fetch = async () => new Response(null, {status: 429});
    expect((await snoopDownload()).headers.get("Location")).toBe(path + "#mac-retry");
  } finally {
    globalThis.fetch = original;
  }
});
