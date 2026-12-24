import { test, expect } from "@playwright/test";
import { churches } from "../../scripts/church-seed-data.mjs";

test("plays, restores, and replays the daily challenge", async ({ page }) => {
	await page.route("https://server.arcgisonline.com/**", (route) => route.fulfill({ status: 204 }));
	await page.goto("/");
	await page.getByRole("link", { name: "Speel de dagelijkse uitdaging." }).click();

	const names = [];
	const scores = [];
	for (let round = 1; round <= 5; round++) {
		await expect(page.getByRole("heading", { name: "Waar staat deze kerk?" })).toBeVisible();
		await expect(page.locator(".game-heading__round")).toHaveText(`Kerk ${round} van 5`, { useInnerText: true });
		const submit = page.getByRole("button", { name: "Bevestig je gok" });
		await expect(submit).toBeDisabled();
		if (round === 1) {
			await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
			await page.locator(".game-map .leaflet-container").click({ position: { x: 200, y: 200 } });
			await expect(submit).toBeEnabled();
			await page.reload();
			await expect(submit).toBeEnabled();
		} else {
			await page.getByText("Marker plaatsen met coördinaten").click();
			await page.getByLabel("Breedtegraad").fill("52");
			await page.getByLabel("Lengtegraad").fill("5");
			await page.getByRole("button", { name: "Plaats marker" }).click();
		}
		await submit.click();
		await expect(page.getByText("Je zocht naar")).toBeVisible();
		const name = await page.locator(".reveal-card h2").innerText();
		const church = churches.find((item) => item.name === name);
		expect(church).toBeDefined();
		await expect(page.locator(".reveal-card__heading").getByText(church.location, { exact: true })).toBeVisible();
		await expect(page.locator(".reveal-card__distance")).toContainText("tussen jouw gok en de kerk");
		await expect(page.locator(".reveal-card__description")).toHaveText(church.historicalDescription);
		const score = Number((await page.locator(".round-points strong").innerText()).replace(/[+.]/g, ""));
		expect(score).toBeGreaterThanOrEqual(0);
		expect(score).toBeLessThanOrEqual(1000);
		names.push(name);
		scores.push(score);
		if (round === 1) {
			await page.reload();
			await expect(page.locator(".reveal-card h2")).toHaveText(name);
			await expect(page.locator(".round-points strong")).toHaveText(`+${score.toLocaleString("nl-NL")}`);
		}
		await page.getByRole("button", { name: round === 5 ? "Bekijk je resultaat" : "Volgende kerk" }).click();
	}

	await expect(page).toHaveURL(/\/resultaat$/);
	await expect(page.getByRole("heading", { name: "Vijf kerken later" })).toBeVisible();
	await expect(page.locator(".result-row")).toHaveCount(5);
	expect(new Set(names)).toEqual(new Set(churches.map((church) => church.name)));
	const total = scores.reduce((sum, score) => sum + score, 0);
	await expect(page.locator(".results-hero__score strong")).toHaveText(total.toLocaleString("nl-NL"));
	await expect(page.locator(".results-hero__score")).toContainText("/ 5.000 punten");
	for (let index = 0; index < names.length; index++) {
		const row = page.locator(".result-row").nth(index);
		await expect(row.locator("h3")).toHaveText(names[index]);
		await expect(row.locator(".result-row__score strong")).toHaveText(`+${scores[index].toLocaleString("nl-NL")}`);
	}
	await page.reload();
	await expect(page.locator(".results-hero__score strong")).toHaveText(total.toLocaleString("nl-NL"));
	await page.getByRole("button", { name: "Opnieuw beginnen (ontwikkeling)" }).click();
	await expect(page).toHaveURL(/\/raad$/);
	await expect(page.locator(".game-heading__round")).toHaveText("Kerk 1 van 5", { useInnerText: true });
	await expect(page.locator(".game-progress__score")).toHaveText("0");
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
});
