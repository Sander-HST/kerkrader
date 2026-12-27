import { test, expect } from "@playwright/test";
import { churches } from "../../scripts/church-seed-data.mjs";

test("double-click never changes the draft between clicks", async ({ page }) => {
	const tileFixture = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#d9d8cf"/></svg>';
	await page.route("https://server.arcgisonline.com/**", (route) =>
		route.fulfill({ status: 200, contentType: "image/svg+xml", body: tileFixture }),
	);
	await page.goto("/");
	await page.getByRole("link", { name: "Speel de dagelijkse uitdaging." }).click();
	const map = page.locator(".game-map .leaflet-container");
	const marker = map.locator(".game-map__guess-pin");
	const submit = page.getByRole("button", { name: "Bevestig je gok" });
	await expect(page.getByRole("heading", { name: "Waar staat deze kerk?" })).toBeVisible();
	await expect(map.locator(".leaflet-tile-loaded").first()).toBeVisible();
	await map.scrollIntoViewIfNeeded();

	async function exerciseDoubleClick(existingGuess) {
		const box = await map.boundingBox();
		if (!box) throw new Error("Map was not visible.");
		const x = box.x + 250;
		const y = box.y + 180;
		const zoomLevel = () => map.locator(".leaflet-tile").evaluateAll((tiles) =>
			Math.max(...tiles.map((tile) => Number(new URL(tile.src).pathname.split("/").at(-3)))),
		);
		const initialZoom = await zoomLevel();
		const draft = await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"));
		const markerStyle = existingGuess ? await marker.getAttribute("style") : null;
		await page.evaluate(() => {
			window.draftWrites = [];
			const setItem = Storage.prototype.setItem;
			const removeItem = Storage.prototype.removeItem;
			Storage.prototype.setItem = function (key, value) {
				if (key === "kerkrader.daily-draft.v2") window.draftWrites.push(value);
				return setItem.call(this, key, value);
			};
			Storage.prototype.removeItem = function (key) {
				if (key === "kerkrader.daily-draft.v2") window.draftWrites.push(null);
				return removeItem.call(this, key);
			};
		});
		await page.mouse.move(x, y);
		await page.mouse.down({ clickCount: 1 });
		await page.mouse.up({ clickCount: 1 });
		await page.waitForTimeout(150);
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await expect(marker).toHaveCount(existingGuess ? 1 : 0);
		if (existingGuess) await expect(marker).toHaveAttribute("style", markerStyle);
		await expect(submit).toBeDisabled();
		expect(await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"))).toBe(draft);
		expect(await page.evaluate(() => window.draftWrites)).toEqual([]);
		await page.mouse.down({ clickCount: 2 });
		await page.waitForTimeout(450);
		await expect(marker).toHaveCount(existingGuess ? 1 : 0);
		expect(await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"))).toBe(draft);
		await page.mouse.up({ clickCount: 2 });
		await expect.poll(zoomLevel).toBe(initialZoom + 1);
		await page.waitForTimeout(800);
		await expect(marker).toHaveCount(existingGuess ? 1 : 0);
		await expect(submit)[existingGuess ? "toBeEnabled" : "toBeDisabled"]();
		expect(await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"))).toBe(draft);
		expect(await page.evaluate(() => window.draftWrites)).toEqual([]);
	}

	await exerciseDoubleClick(false);
	await map.click({ position: { x: 120, y: 180 } });
	await expect(submit).toBeEnabled({ timeout: 2000 });
	await expect(marker).toHaveCount(1);
	await exerciseDoubleClick(true);

	await page.getByText("Alternatief: coördinaten invoeren").click();
	await page.getByLabel("Breedtegraad").fill("52");
	await page.getByLabel("Lengtegraad").fill("5");
	await map.click({ position: { x: 120, y: 180 } });
	await page.getByRole("button", { name: "Plaats marker" }).click();
	await page.waitForTimeout(700);
	expect(
		JSON.parse(await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2"))).coordinates,
	).toEqual({ lat: 52, lng: 5 });
});

test("plays, restores, and replays the daily challenge", async ({ page }) => {
	const tileFixture = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#d9d8cf"/></svg>';
	await page.route("https://server.arcgisonline.com/**", (route) =>
		route.fulfill({ status: 200, contentType: "image/svg+xml", body: tileFixture }),
	);
	await page.goto("/");
	await page.getByRole("link", { name: "Speel de dagelijkse uitdaging." }).click();

	const names = [];
	const scores = [];
	const map = page.locator(".game-map .leaflet-container");
	let mapElement;
	let tileLayer;
	async function getGuessPoint() {
		return map.locator(".game-map__guess-pin").evaluate((marker) => {
			const bounds = marker.getBoundingClientRect();
			return { x: bounds.left + 19, y: bounds.top + 48 };
		});
	}
	async function expectMapAndTilesRetained() {
		const retained = await page.evaluate(
			([mapNode, tileNode]) =>
				mapNode === document.querySelector(".game-map .leaflet-container") &&
				tileNode === document.querySelector(".game-map .leaflet-tile-pane > .leaflet-layer"),
			[mapElement, tileLayer],
		);
		expect(retained).toBe(true);
	}

	for (let round = 1; round <= 5; round++) {
		await expect(page.getByRole("heading", { name: "Waar staat deze kerk?" })).toBeVisible();
		await expect(page.locator(".game-heading__round")).toHaveText(`Kerk ${round} van 5`, { useInnerText: true });
		const submit = page.getByRole("button", { name: "Bevestig je gok" });
		await expect(submit).toBeDisabled();
		if (round === 1) {
			await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
			await expect(page.getByLabel("Breedtegraad")).toBeHidden();
			await expect(map).toHaveCount(1);
			await map.dblclick({ position: { x: 280, y: 190 } });
			await expect(submit).toBeDisabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(0);

			const mapBox = await map.boundingBox();
			if (!mapBox) throw new Error("Map was not visible.");
			await page.mouse.move(mapBox.x + 100, mapBox.y + 150);
			await page.mouse.down();
			await page.mouse.move(mapBox.x + 150, mapBox.y + 150, { steps: 5 });
			await page.mouse.up();
			await expect(submit).toBeDisabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(0);

			await page.waitForTimeout(400);
			const mapPaneStyle = await map.locator(".leaflet-map-pane").getAttribute("style");
			await map.click({ position: { x: 200, y: 200 } });
			await expect(submit).toBeEnabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			await expect(map.locator(".leaflet-map-pane")).toHaveAttribute("style", mapPaneStyle);

			const draftBeforeWheel = await page.evaluate(() =>
				localStorage.getItem("kerkrader.daily-draft.v2"),
			);
			const mapBounds = await map.boundingBox();
			if (!mapBounds) throw new Error("Map was not visible.");
			const cursor = { x: mapBounds.x + 350, y: mapBounds.y + 110 };
			const guessPointBeforeWheel = await getGuessPoint();
			const expectedGuessPoint = {
				x: cursor.x + 2 * (guessPointBeforeWheel.x - cursor.x),
				y: cursor.y + 2 * (guessPointBeforeWheel.y - cursor.y),
			};
			await page.mouse.move(cursor.x, cursor.y);
			await page.mouse.wheel(0, -60);
			await expect
				.poll(async () => {
					const point = await getGuessPoint();
					return Math.hypot(point.x - expectedGuessPoint.x, point.y - expectedGuessPoint.y);
				})
				.toBeLessThan(6);
			await expect(submit).toBeEnabled();
			await expect
				.poll(() => page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2")))
				.toBe(draftBeforeWheel);
			const mapPaneStyleAfterWheel = await map.locator(".leaflet-map-pane").getAttribute("style");

			const markerStyle = await map.locator(".game-map__guess-pin").getAttribute("style");
			await map.click({ position: { x: 260, y: 250 } });
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			await expect(map.locator(".game-map__guess-pin")).not.toHaveAttribute("style", markerStyle);
			await expect(map.locator(".leaflet-map-pane")).toHaveAttribute("style", mapPaneStyleAfterWheel);

			const draftBeforeDoubleClick = await page.evaluate(() =>
				localStorage.getItem("kerkrader.daily-draft.v2"),
			);
			await map.dblclick({ position: { x: 300, y: 280 } });
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			await expect
				.poll(() => page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2")))
				.toBe(draftBeforeDoubleClick);

			await page.reload();
			await expect(submit).toBeEnabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			mapElement = await map.evaluateHandle((element) => element);
			tileLayer = await page
				.locator(".game-map .leaflet-tile-pane > .leaflet-layer")
				.evaluateHandle((element) => element);
		} else {
			await page.getByText("Alternatief: coördinaten invoeren").click();
			if (round === 2) {
				await page.getByLabel("Breedtegraad").fill("91");
				await page.getByLabel("Lengtegraad").fill("5");
				await expect(page.getByRole("button", { name: "Plaats marker" })).toBeDisabled();
			}
			await page.getByLabel("Breedtegraad").fill("52");
			await page.getByLabel("Lengtegraad").fill("5");
			await page.getByRole("button", { name: "Plaats marker" }).click();
		}
		await submit.click();
		await expect(page.getByText("Je zocht naar")).toBeVisible();
		await expectMapAndTilesRetained();
		await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
		await expect(map.locator(".leaflet-marker-icon")).toHaveCount(2);
		await expect(map.locator(".leaflet-overlay-pane path")).toHaveCount(1);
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
			mapElement = await map.evaluateHandle((element) => element);
			tileLayer = await page
				.locator(".game-map .leaflet-tile-pane > .leaflet-layer")
				.evaluateHandle((element) => element);
		}
		await page.getByRole("button", { name: round === 5 ? "Bekijk je resultaat" : "Volgende kerk" }).click();
		if (round < 5) {
			await expect(page.locator(".game-heading__round")).toHaveText(`Kerk ${round + 1} van 5`, { useInnerText: true });
			await expectMapAndTilesRetained();
			await expect(map.locator(".leaflet-marker-icon")).toHaveCount(0);
			await expect(map.locator(".leaflet-overlay-pane path")).toHaveCount(0);
		}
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

test("touch taps and pinch zoom preserve the draft guess", async ({ browser }) => {
	const context = await browser.newContext({
		isMobile: true,
		hasTouch: true,
		viewport: { width: 390, height: 844 },
	});
	try {
		const page = await context.newPage();
		const tileFixture = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#d9d8cf"/></svg>';
		let holdTileResponses = false;
		let notifySlowTileRequest;
		const slowTileRequest = new Promise((resolve) => {
			notifySlowTileRequest = resolve;
		});
		let releaseSlowTileResponses;
		const slowTileResponseGate = new Promise((resolve) => {
			releaseSlowTileResponses = resolve;
		});
		await page.route("https://server.arcgisonline.com/**", (route) =>
			(async () => {
				if (holdTileResponses) {
					notifySlowTileRequest();
					await slowTileResponseGate;
				}
				await route.fulfill({ status: 200, contentType: "image/svg+xml", body: tileFixture });
			})(),
		);
		await page.goto("http://127.0.0.1:4179/");
		await page.getByRole("link", { name: "Speel de dagelijkse uitdaging." }).click();
		await expect(page.getByRole("heading", { name: "Waar staat deze kerk?" })).toBeVisible();

		const map = page.locator(".game-map .leaflet-container");
		await expect(map).toHaveClass(/leaflet-touch-zoom/);
		await expect.poll(() => map.locator(".leaflet-tile-loaded").count()).toBeGreaterThan(0);
		await map.tap({ position: { x: 100, y: 130 } });
		const submit = page.getByRole("button", { name: "Bevestig je gok" });
		await expect(submit).toBeEnabled();
		await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
		await expect(map.locator(".leaflet-control-attribution")).toBeVisible();
		const draftBeforePinch = await page.evaluate(() =>
			localStorage.getItem("kerkrader.daily-draft.v2"),
		);
		const guessPointBeforePinch = await map
			.locator(".game-map__guess-pin")
			.evaluate((marker) => {
				const bounds = marker.getBoundingClientRect();
				return { x: bounds.left + 19, y: bounds.top + 48 };
			});
		const mapBounds = await map.boundingBox();
		if (!mapBounds) throw new Error("Map was not visible.");
		const existingTile = await map
			.locator(".leaflet-tile-loaded")
			.first()
			.evaluateHandle((tile) => tile);
		const tileLayer = await map
			.locator(".leaflet-tile-pane > .leaflet-layer")
			.evaluateHandle((layer) => layer);
		const centerX = mapBounds.x + mapBounds.width / 2;
		const centerY = mapBounds.y + mapBounds.height / 2;
		const scrollY = await page.evaluate(() => window.scrollY);
		const cdp = await context.newCDPSession(page);
		holdTileResponses = true;
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [
				{ x: centerX - 24, y: centerY, id: 1, radiusX: 8, radiusY: 8, force: 1 },
				{ x: centerX + 24, y: centerY, id: 2, radiusX: 8, radiusY: 8, force: 1 },
			],
		});
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [
				{ x: centerX - 50, y: centerY, id: 1, radiusX: 8, radiusY: 8, force: 1 },
				{ x: centerX + 50, y: centerY, id: 2, radiusX: 8, radiusY: 8, force: 1 },
			],
		});
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await slowTileRequest;
		expect(await existingTile.evaluate((tile) => tile.isConnected)).toBe(true);
		expect(
			await page.evaluate(
				(layer) =>
					layer === document.querySelector(".game-map .leaflet-tile-pane > .leaflet-layer"),
				tileLayer,
			),
		).toBe(true);
		expect(await map.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
			"rgb(217, 216, 207)",
		);
		const markerMoved = async () => {
			const point = await map.locator(".game-map__guess-pin").evaluate((marker) => {
				const bounds = marker.getBoundingClientRect();
				return { x: bounds.left + 19, y: bounds.top + 48 };
			});
			return Math.hypot(
				point.x - guessPointBeforePinch.x,
				point.y - guessPointBeforePinch.y,
			);
		};
		await expect.poll(markerMoved).toBeGreaterThan(5);
		await expect(submit).toBeEnabled();
		await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
		await expect
			.poll(() => page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2")))
			.toBe(draftBeforePinch);
		expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);

		holdTileResponses = false;
		releaseSlowTileResponses();
		await cdp.detach();
		await existingTile.dispose();
		await tileLayer.dispose();
		const mapWidth = await map.evaluate((element) => element.clientWidth);
		await page.setViewportSize({ width: 340, height: 780 });
		await expect.poll(() => map.evaluate((element) => element.clientWidth)).toBeLessThan(mapWidth);
		await expect(map.locator(".leaflet-control-attribution")).toBeVisible();
	} finally {
		await context.close();
	}
});
