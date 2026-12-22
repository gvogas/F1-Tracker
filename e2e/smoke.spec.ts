import { expect, test, type Locator, type Page } from "@playwright/test";

/** Problems the page reports by itself fail the test, whatever is on screen. */
test.beforeEach(({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
});

const tower = (page: Page): Locator => page.getByRole("table").first().locator("tbody tr");

/** What the map's canvas shows, to compare two moments. */
const picture = (page: Page): Promise<string> =>
  page
    .locator("canvas")
    .first()
    .evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());

test("home leads to the latest race", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Japanese Grand Prix" })).toBeVisible();
  await expect(page.getByRole("timer")).toContainText("days");
  await expect(page.getByRole("link", { name: "Full standings" })).toHaveCount(2);
  await page.getByRole("link", { name: "Watch the replay" }).click();
  await expect(page).toHaveURL(/\/replay\/90023$/);
  await expect(tower(page)).toHaveCount(20);
});

test("live plays the latest race when nothing is on", async ({ page }) => {
  await page.goto("/live");
  await expect(tower(page)).toHaveCount(20);
  await expect(page.getByText("No session is live")).toBeVisible();
  const before = await picture(page);
  await expect.poll(() => picture(page)).not.toBe(before);
});

test("a replay can be scrubbed", async ({ page }) => {
  await page.goto("/replay/90023");
  await expect(tower(page)).toHaveCount(20);
  const slider = page.getByRole("slider");
  const start = await slider.inputValue();
  await slider.focus();
  await page.keyboard.press("End");
  await expect(page.getByText(/CHEQUERED FLAG/).first()).toBeVisible();
  await page.keyboard.press("Home");
  await expect(page.getByText(/CHEQUERED FLAG/)).toHaveCount(0);
  expect(Number(await slider.inputValue())).toBeLessThanOrEqual(Number(start) + 5_000);
});

test("a favourite is marked everywhere and remembered", async ({ page }) => {
  await page.goto("/profile");
  await page.getByLabel("Driver").selectOption({ label: "Max Maple" });
  await page.getByRole("link", { name: "Standings" }).click();
  const row = page.getByRole("row", { name: /Max Maple/ }).first();
  await expect(row.getByRole("img", { name: "Favourite" })).toBeVisible();
  await page.goto("/live");
  await expect(
    tower(page).filter({ hasText: "MAP" }).getByRole("img", { name: "Favourite" }),
  ).toBeVisible();
});

test("every page opens on a phone without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of [
    "/",
    "/live",
    "/replay",
    "/standings",
    "/calendar",
    "/drivers/maple",
    "/profile",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeAttached();
    await expect(page.getByText(/^(Loading|Connecting)/)).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBe(0);
  }
});
