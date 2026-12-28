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
  expect(html).toContain("https://github.com/splitintech/snoop/archive/refs/heads/main.zip");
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

test("mobile navigation, manual selection and source download work with reduced motion", async ({ page }) => {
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
  await page.locator("header [data-get]").click();
  await expect(page.locator("dialog .get")).toHaveAttribute("href", /main\.zip$/);
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).toBeHidden();
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
});
