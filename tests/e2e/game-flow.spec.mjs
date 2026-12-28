import { test, expect } from "@playwright/test";

async function placeGuess(page) {
	await page.getByText("Marker plaatsen met coördinaten").click();
	await page.getByLabel("Breedtegraad").fill("52");
	await page.getByLabel("Lengtegraad").fill("5");
	await page.getByRole("button", { name: "Plaats marker" }).click();
}

test("keyboard actions respect focused controls and serialize mutations across refresh", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/raad");
	await placeGuess(page);
	await page.reload();
	const submit = page.getByRole("button", { name: "Bevestig je gok" });
	await expect(submit).toBeEnabled();

	let requests = 0;
	let release;
	const gate = new Promise((resolve) => { release = resolve; });
	await page.route("**/api/game/guess", async (route) => {
		requests++;
		await gate;
		await route.continue();
	});

	const opener = page.getByRole("button", { name: "Vergroot de kerkfoto" });
	await opener.click();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("dialog")).toBeVisible();
	expect(requests).toBe(0);
	await page.keyboard.press("Escape");
	await page.evaluate(() => {
		document.activeElement.blur();
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true }));
	});
	expect(requests).toBe(0);
	await page.keyboard.press("Enter");
	await expect(page.getByRole("button", { name: "Je gok wordt vastgelegd…" })).toBeDisabled();
	await page.keyboard.press("Enter");
	expect(requests).toBe(1);
	release();
	await expect(page.getByText("Je zocht naar")).toBeVisible();
	await expect(page.locator(".game-progress__tower.is-complete")).toHaveCount(1);
	await page.reload();
	await expect(page.getByText("Je zocht naar")).toBeVisible();
	await expect(page.locator(".game-progress__tower.is-complete")).toHaveCount(1);
	await page.evaluate(() => document.activeElement.blur());
	await page.keyboard.press("Enter");
	await expect(page.locator(".game-heading__round")).toHaveText("Kerk 2 van 5", { useInnerText: true });
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
});

test("an ambiguous submission remains locked until server progress can be restored", async ({ page }) => {
	await page.goto("/raad");
	await placeGuess(page);
	let guesses = 0;
	let failRestore = true;
	await page.route("**/api/game", async (route) => {
		if (failRestore) await route.abort();
		else await route.continue();
	});
	await page.route("**/api/game/guess", async (route) => {
		guesses++;
		await route.fetch();
		await route.abort();
	});
	await page.getByRole("button", { name: "Bevestig je gok" }).click();
	const retry = page.getByRole("button", { name: "Controleer je voortgang opnieuw" });
	await expect(retry).toBeVisible();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
	expect(guesses).toBe(1);
	failRestore = false;
	await retry.click();
	await expect(page.getByText("Je zocht naar")).toBeVisible();
	await expect(retry).toBeHidden();
	await expect(page.locator(".game-progress__tower.is-complete")).toHaveCount(1);
	expect(guesses).toBe(1);
});

test("a failed guess preserves its draft and stale drafts are discarded", async ({ page }) => {
	await page.goto("/raad");
	await placeGuess(page);
	await page.route("**/api/game/guess", (route) => route.abort());
	await page.getByRole("button", { name: "Bevestig je gok" }).click();
	await expect(page.getByText("Je gok bevestigen is niet gelukt. Probeer het opnieuw.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	await page.reload();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	await page.evaluate(() => {
		localStorage.setItem("kerkrader.daily-draft.v2", JSON.stringify({
			date: "2020-01-01", roundIndex: 0, coordinates: { lat: 52, lng: 5 },
		}));
	});
	await page.reload();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
	expect(await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"))).toBeNull();
	await page.evaluate(() => localStorage.setItem("kerkrader.daily-draft.v2", "{"));
	await page.reload();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
	expect(await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"))).toBeNull();
});
