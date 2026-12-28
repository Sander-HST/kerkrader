import { test, expect } from "@playwright/test";

test("playground reports missing archive configuration without affecting navigation", async ({ page }) => {
	await page.goto("/dev/cartography");
	await expect(page.getByRole("heading", { name: "Historische kaartenwerkplaats" })).toBeVisible();
	await expect(page.getByRole("alert")).toContainText("Geen kaartarchief ingesteld");
	await expect(page.getByText("OpenStreetMap-bijdragers").first()).toBeVisible();
	await expect(page.getByLabel("Plaatsnamen")).toBeDisabled();
	await expect(page.getByLabel("Straatnamen")).toBeDisabled();
	await expect(page.getByText("Kaartnamen zijn uitgeschakeld")).toBeVisible();
	await page.goto("/");
	await page.goto("/dev/cartography");
	await expect(page.getByLabel("Plaatsnamen")).not.toBeChecked();
});
