import { test, expect } from "@playwright/test";

test.describe("MapFilterPanel covers Mapbox logo", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".mapboxgl-ctrl-logo", { timeout: 15_000 });
  });

  test("layers button sits on top of the Mapbox logo", async ({ page }) => {
    const logo = page.locator(".mapboxgl-ctrl-logo");
    const layersBtn = page.getByRole("button", { name: /שכבות|layers/i });

    await expect(logo).toBeVisible();
    await expect(layersBtn).toBeVisible();

    const logoBox = await logo.boundingBox();
    const btnBox = await layersBtn.boundingBox();

    expect(logoBox).not.toBeNull();
    expect(btnBox).not.toBeNull();

    // The button should overlap the logo area (cover it)
    const logoRight = logoBox!.x + logoBox!.width;
    const logoBottom = logoBox!.y + logoBox!.height;
    const btnRight = btnBox!.x + btnBox!.width;
    const btnBottom = btnBox!.y + btnBox!.height;

    // Button should start at or before the logo's left edge
    // and extend past it, and vertically overlap as well
    expect(btnBox!.x).toBeLessThanOrEqual(logoRight);
    expect(btnRight).toBeGreaterThanOrEqual(logoBox!.x);
    expect(btnBox!.y).toBeLessThanOrEqual(logoBottom);
    expect(btnBottom).toBeGreaterThanOrEqual(logoBox!.y);

    // Verify the button's z-index is visually on top by checking
    // that clicking the button area opens the panel (not intercepted by logo)
    await layersBtn.click();
    const chips = page.locator('[data-testid="layer-chip"]');
    await expect(chips.first()).toBeVisible({ timeout: 3_000 });
  });

  test("open panel shows chips in a single column", async ({ page }) => {
    const layersBtn = page.getByRole("button", { name: /שכבות|layers/i });
    await layersBtn.click();

    const chips = page.locator('[data-testid="layer-chip"]');
    await expect(chips.first()).toBeVisible({ timeout: 3_000 });

    const count = await chips.count();
    expect(count).toBeGreaterThan(1);

    // All chips should have roughly the same X coordinate (single column)
    const xPositions: number[] = [];
    for (let i = 0; i < count; i++) {
      const box = await chips.nth(i).boundingBox();
      expect(box).not.toBeNull();
      xPositions.push(box!.x);
    }

    const baseX = xPositions[0];
    for (const x of xPositions) {
      expect(Math.abs(x - baseX)).toBeLessThan(5);
    }
  });
});
