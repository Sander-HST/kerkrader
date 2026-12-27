import { test, expect } from "@playwright/test";
import { churches } from "../../scripts/church-seed-data.mjs";

test("single-click places immediately and double-click places and zooms", async ({ page }) => {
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

	const zoomLevel = () => map.locator(".leaflet-tile").evaluateAll((tiles) =>
		Math.max(...tiles.map((tile) => Number(new URL(tile.src).pathname.split("/").at(-3)))),
	);
	const initialZoom = await zoomLevel();
	const mapPaneStyle = await map.locator(".leaflet-map-pane").getAttribute("style");
	await map.click({ position: { x: 120, y: 180 } });
	await expect(submit).toBeEnabled();
	await expect(marker).toHaveCount(1);
	const firstGuess = JSON.parse(
		await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2")),
	).coordinates;
	await expect(map.locator(".leaflet-map-pane")).toHaveAttribute("style", mapPaneStyle);

	await map.dblclick({ position: { x: 300, y: 280 } });
	await expect.poll(zoomLevel).toBe(initialZoom + 1);
	await expect(marker).toHaveCount(1);
	await expect(submit).toBeEnabled();
	const secondGuess = JSON.parse(
		await page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2")),
	).coordinates;
	expect(secondGuess).not.toEqual(firstGuess);

	await page.getByText("Marker plaatsen met coördinaten").click();
	await page.getByLabel("Breedtegraad").fill("52");
	await page.getByLabel("Lengtegraad").fill("5");
	await map.click({ position: { x: 120, y: 180 } });
	await page.getByRole("button", { name: "Plaats marker" }).focus();
	await page.keyboard.press("Enter");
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
	async function waitForMapMotion() {
		await map.evaluate(() => new Promise((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(resolve)),
		));
		await expect(map.locator(".leaflet-map-pane")).not.toHaveClass(/leaflet-(pan|zoom)-anim/);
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
			await expect(submit).toBeEnabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			await waitForMapMotion();
			const guessAfterDoubleClick = await page.evaluate(() =>
				localStorage.getItem("kerkrader.daily-draft.v2"),
			);

			const mapBox = await map.boundingBox();
			if (!mapBox) throw new Error("Map was not visible.");
			await page.mouse.move(mapBox.x + 100, mapBox.y + 150);
			await page.mouse.down();
			await page.mouse.move(mapBox.x + 150, mapBox.y + 150, { steps: 5 });
			await page.mouse.up();
			await waitForMapMotion();
			await expect(submit).toBeEnabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			await expect
				.poll(() => page.evaluate(() => localStorage.getItem("kerkrader.daily-draft.v2")))
				.toBe(guessAfterDoubleClick);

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
				.not.toBe(draftBeforeDoubleClick);

			await page.reload();
			await expect(submit).toBeEnabled();
			await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
			mapElement = await map.evaluateHandle((element) => element);
			tileLayer = await page
				.locator(".game-map .leaflet-tile-pane > .leaflet-layer")
				.evaluateHandle((element) => element);
		} else {
			await page.getByText("Marker plaatsen met coördinaten").click();
			if (round === 2) {
				await page.getByLabel("Breedtegraad").fill("91");
				await page.getByLabel("Lengtegraad").fill("5");
				await expect(page.getByRole("button", { name: "Plaats marker" })).toBeDisabled();
			}
			await page.getByLabel("Breedtegraad").fill("52");
			await page.getByLabel("Lengtegraad").fill("5");
			await page.getByRole("button", { name: "Plaats marker" }).click();
		}
		const responsePromise = page.waitForResponse((response) =>
			response.url().endsWith("/api/game/guess") && response.request().method() === "POST",
		);
		await submit.click();
		const submitted = await (await responsePromise).json();
		const authoritativeResult = submitted.rounds[round - 1].result;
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
		await expect(page.locator(".round-points strong")).toHaveText(`+${authoritativeResult.score.toLocaleString("nl-NL")}`);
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

test("reveal frames exact, ordinary and distant guesses without replaying on restore", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.route("https://server.arcgisonline.com/**", (route) =>
		route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }),
	);
	await page.goto("/");
	await page.getByRole("link", { name: "Speel de dagelijkse uitdaging." }).click();
	const map = page.locator(".game-map .leaflet-container");
	let mapElement = await map.evaluateHandle((element) => element);
	for (let round = 0; round < 3; round++) {
		const clue = await page.locator(".game-clue__text").innerText();
		const church = churches.find((item) => item.clue === clue);
		expect(church).toBeDefined();
		const guess = round === 0 ? church.coordinates : round === 1 ? { lat: 52, lng: 5 } : { lat: -20, lng: -160 };
		await page.getByText("Marker plaatsen met coördinaten").click();
		await page.getByLabel("Breedtegraad").fill(String(guess.lat));
		await page.getByLabel("Lengtegraad").fill(String(guess.lng));
		await page.getByRole("button", { name: "Plaats marker" }).click();
		await expect(page.locator(".game-map__answer-pin")).toHaveCount(0);
		await expect(page.locator(".reveal-card")).toHaveCount(0);
		const responsePromise = page.waitForResponse((response) =>
			response.url().endsWith("/api/game/guess") && response.request().method() === "POST",
		);
		await page.getByRole("button", { name: "Bevestig je gok" }).click();
		const submitted = await (await responsePromise).json();
		const result = submitted.rounds[round].result;
		await expect(page.locator(".reveal-card h2")).toHaveText(result.churchName);
		await expect(page.locator(".reveal-card__heading")).toContainText(result.location);
		await expect(page.locator(".round-points strong")).toHaveText(`+${result.score.toLocaleString("nl-NL")}`);
		await expect(page.locator(".reveal-card__description")).toHaveText(result.historicalDescription);
		const distance = result.distanceKm < 1
			? `${Math.round(result.distanceKm * 1000).toLocaleString("nl-NL")} meter`
			: `${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(result.distanceKm)} km`;
		await expect(map.locator(".game-map__distance")).toHaveText(distance);
		await expect(page.locator(".reveal-card__distance")).toContainText(distance);
		await expect(page.locator('[role="status"]').filter({ hasText: result.churchName })).toContainText(`${result.score.toLocaleString("nl-NL")} punten`);
		await expect(map.locator(".game-map__answer-pin")).toHaveCount(1);
		await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
		await expect.poll(async () => map.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			return [...element.querySelectorAll(".game-map__guess-pin, .game-map__answer-pin")].every((marker) => {
				const pin = marker.getBoundingClientRect();
				return pin.left >= bounds.left && pin.right <= bounds.right && pin.top >= bounds.top && pin.bottom <= bounds.bottom;
			});
		})).toBe(true);
		expect(await map.evaluate((element, original) => element === original, mapElement)).toBe(true);
		if (round === 0) {
			expect(result.distanceKm).toBe(0);
			await expect(page.getByText("Heilige precisie!", { exact: true })).toBeVisible();
			await expect(map.locator(".game-map__guess-pin")).toHaveClass(/coincident/);
			await page.getByRole("button", { name: "Zoom in" }).click();
			const paneStyle = await map.locator(".leaflet-map-pane").getAttribute("style");
			await page.waitForTimeout(1000);
			await expect(map.locator(".leaflet-map-pane")).toHaveAttribute("style", paneStyle);
			await page.reload();
			await expect(page.locator(".round-points strong")).toHaveText(`+${result.score.toLocaleString("nl-NL")}`);
			await expect(map.locator(".game-map__reveal-line")).not.toHaveClass(/animated/);
			await mapElement.dispose();
			mapElement = await map.evaluateHandle((element) => element);
		}
		await page.getByRole("button", { name: "Volgende kerk" }).click();
		await expect(map.locator(".leaflet-marker-icon")).toHaveCount(0);
		await expect(map.locator(".game-map__distance")).toHaveCount(0);
	}
	await mapElement.dispose();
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
