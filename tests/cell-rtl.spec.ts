import { test, expect } from "@playwright/test";

test.describe("CellInsightsPanel RTL", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    // Wait for the plan search input to be ready (more reliable than waiting for Mapbox logo)
    await page.waitForSelector('[aria-label="search plan"]', { timeout: 20_000 });
  });

  test("DataRow labels appear to the right of values in Hebrew", async ({ page }) => {
    // Search for the plan
    const planInput = page.getByRole("textbox", { name: /search plan/i });
    await planInput.fill("102-0073593");
    await planInput.press("Enter");

    // Wait for the plan drawer / cell search to become available
    const cellInput = page.getByRole("textbox", { name: /search cell/i });
    await expect(cellInput).toBeVisible({ timeout: 15_000 });

    // Search for cell 747
    await cellInput.fill("747");
    await cellInput.press("Enter");

    // Wait for the "פירוט שטחי בניה" section title to appear
    await expect(page.getByText("פירוט שטחי בניה")).toBeVisible({ timeout: 15_000 });

    // Get bounding boxes for the first DataRow label and value
    // Label = "מעל קרקע" (text.secondary Typography - first child)
    // Value = number (second child with direction:ltr)
    const labelEl = page.getByText("מעל קרקע").first();
    const valueEl = page.getByText(/מ"ר/).first(); // first מ"ר value

    await expect(labelEl).toBeVisible();
    await expect(valueEl).toBeVisible();

    const labelBox = await labelEl.boundingBox();
    const valueBox = await valueEl.boundingBox();

    expect(labelBox).not.toBeNull();
    expect(valueBox).not.toBeNull();

    // In RTL layout: label is on the RIGHT (higher x + width), value is on the LEFT (lower x)
    // i.e. label's left edge should be to the RIGHT of value's left edge
    expect(labelBox!.x).toBeGreaterThan(valueBox!.x);
  });

  test("RuleRow icon appears to the right of the text in Hebrew", async ({ page }) => {
    // Search for the plan
    const planInput = page.getByRole("textbox", { name: /search plan/i });
    await planInput.fill("102-0073593");
    await planInput.press("Enter");

    const cellInput = page.getByRole("textbox", { name: /search cell/i });
    await expect(cellInput).toBeVisible({ timeout: 15_000 });

    await cellInput.fill("747");
    await cellInput.press("Enter");

    // Wait for "דרישות בינוי" section
    await expect(page.getByText("דרישות בינוי")).toBeVisible({ timeout: 15_000 });

    // Find the Typography element that directly contains the green area rule text
    // Using a more specific locator: the <p> tag that contains only the rule text
    const ruleTextEl = page.locator("p").filter({ hasText: /שטח גינון/ }).first();
    await expect(ruleTextEl).toBeVisible();
    const textBox = await ruleTextEl.boundingBox();

    // The icon SVG is a sibling of the Typography, inside the same RuleRow Box
    // Navigate up to the RuleRow container and find the SVG sibling
    const ruleRowBox_el = ruleTextEl.locator("..");
    const svgInRow = ruleRowBox_el.locator("svg").first();
    await expect(svgInRow).toBeVisible();
    const svgBox = await svgInRow.boundingBox();

    expect(textBox).not.toBeNull();
    expect(svgBox).not.toBeNull();

    // In RTL with row-reverse: icon (first DOM child) appears at the RIGHT,
    // text (second DOM child) appears to the LEFT.
    // Icon's right edge should be past the text's right edge.
    const iconRight = svgBox!.x + svgBox!.width;
    const textRight = textBox!.x + textBox!.width;
    expect(iconRight).toBeGreaterThan(textRight);
  });
});
