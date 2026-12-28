import { test, expect } from "@playwright/test";
import { makeRepresentativePmtiles } from "../helpers/representative-pmtiles.mjs";

test("custom game map plays all rounds over range requests without remounting", async ({ page }) => {
	const archive = makeRepresentativePmtiles();
	const ranges = [];
	const fulfilledStatuses = [];
	let submissions = 0;
	page.on("request", (request) => {
		if (request.method() === "POST" && new URL(request.url()).pathname === "/api/game/guess") submissions++;
	});
	await page.route("http://127.0.0.1:8088/netherlands.pmtiles", async (route) => {
		const request = route.request();
		const range = request.headers().range;
		if (!range) {
			fulfilledStatuses.push(200);
			await route.fulfill({
				status: 200,
				contentType: "application/vnd.pmtiles",
				headers: { "access-control-allow-origin": "*" },
				body: archive,
			});
			return;
		}
		const match = /^bytes=(\d+)-(\d+)$/.exec(range);
		if (!match) {
			fulfilledStatuses.push(416);
			await route.fulfill({ status: 416, headers: { "access-control-allow-origin": "*" } });
			return;
		}
		const start = Number(match[1]);
		const end = Math.min(Number(match[2]), archive.length - 1);
		ranges.push(range);
		fulfilledStatuses.push(206);
		await route.fulfill({
			status: 206,
			contentType: "application/vnd.pmtiles",
			headers: {
				"accept-ranges": "bytes",
				"content-range": `bytes ${start}-${end}/${archive.length}`,
				"access-control-allow-origin": "*",
				"access-control-expose-headers": "Accept-Ranges, Content-Range, Content-Length",
			},
			body: archive.subarray(start, end + 1),
		});
	});

	await page.goto("/raad");
	const map = page.locator(".game-map .maplibregl-map");
	await expect(map).toBeVisible();
	await expect(map.locator(".maplibregl-canvas")).toBeVisible();
	await expect(map.locator(".maplibregl-ctrl-attrib")).toContainText("OpenStreetMap");
	expect(ranges.length).toBeGreaterThan(0);
	expect(fulfilledStatuses.every((status) => status === 206)).toBe(true);
	const initialRangeCount = ranges.length;
	await page.getByLabel("Gemeentegrenzen").check();
	await page.getByLabel("Kerken benadrukken").check();
	await expect(page.getByLabel("Gemeentegrenzen")).toBeChecked();
	await expect(page.getByLabel("Kerken benadrukken")).toBeChecked();
	expect(ranges).toHaveLength(initialRangeCount);
	await expect(map.locator(".maplibregl-canvas")).toHaveCount(1);

	const mapCanvas = await map.locator(".maplibregl-canvas").evaluateHandle((element) => element);
	const canvas = map.locator(".maplibregl-canvas");
	const bounds = await canvas.boundingBox();
	if (!bounds) throw new Error("Map canvas has no visible bounds");
	const startX = bounds.x + bounds.width / 2;
	const startY = bounds.y + bounds.height / 2;
	await page.mouse.move(startX, startY);
	await page.mouse.down();
	await page.mouse.move(startX + 80, startY + 45, { steps: 6 });
	await page.mouse.up();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
	await page.mouse.move(startX, startY);
	await page.mouse.wheel(0, -180);
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
	const mapContainer = page.locator(".game-map__custom");
	const touchClient = await page.context().newCDPSession(page);
	await touchClient.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
	const zoomBeforePinch = Number(await mapContainer.getAttribute("data-zoom"));
	await touchClient.send("Input.dispatchTouchEvent", {
		type: "touchStart",
		touchPoints: [
			{ x: startX - 30, y: startY, id: 1 },
			{ x: startX + 30, y: startY, id: 2 },
		],
	});
	await touchClient.send("Input.dispatchTouchEvent", {
		type: "touchMove",
		touchPoints: [
			{ x: startX - 70, y: startY, id: 1 },
			{ x: startX + 70, y: startY, id: 2 },
		],
	});
	await touchClient.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await expect.poll(async () => Number(await mapContainer.getAttribute("data-zoom"))).toBeGreaterThan(zoomBeforePinch);
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
	await touchClient.send("Emulation.setTouchEmulationEnabled", { enabled: false });
	await touchClient.detach();
	const zoomBeforeEmptyDoubleClick = Number(await mapContainer.getAttribute("data-zoom"));
	await canvas.dblclick({ position: { x: bounds.width / 2, y: bounds.height / 2 } });
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	await expect.poll(async () => Number(await mapContainer.getAttribute("data-zoom"))).toBeGreaterThan(zoomBeforeEmptyDoubleClick);
	await expect(map.locator(".game-map__custom-pin")).toHaveCount(1);

	const clickA = { x: 240, y: 170 };
	const clickB = { x: 330, y: 230 };
	const doubleClickPosition = { x: 420, y: 260 };
	const canvasContainer = map.locator(".maplibregl-canvas-container");
	const viewportTransform = await canvasContainer.evaluate((element) => getComputedStyle(element).transform);
	await canvas.click({ position: clickA });
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	expect(await canvasContainer.evaluate((element) => getComputedStyle(element).transform)).toBe(viewportTransform);
	const guessPin = map.locator(".game-map__custom-pin:has(.game-map__guess-pin)");
	await expect(guessPin).toHaveCount(1);
	const firstPin = await guessPin.boundingBox();
	if (!firstPin) throw new Error("Guess pin is not visible after a single click");
	const anchoredX = firstPin.x + firstPin.width / 2;
	const anchoredY = firstPin.y + firstPin.height;
	const zoomBeforeWheel = Number(await mapContainer.getAttribute("data-zoom"));
	await page.mouse.move(anchoredX, anchoredY);
	await page.mouse.wheel(0, -120);
	await expect.poll(async () => Number(await mapContainer.getAttribute("data-zoom"))).toBeGreaterThan(zoomBeforeWheel);
	const pinAfterWheel = await guessPin.boundingBox();
	if (!pinAfterWheel) throw new Error("Guess pin disappeared during cursor-anchored zoom");
	expect(Math.abs(pinAfterWheel.x + pinAfterWheel.width / 2 - anchoredX)).toBeLessThan(3);
	expect(Math.abs(pinAfterWheel.y + pinAfterWheel.height - anchoredY)).toBeLessThan(3);
	await page.waitForTimeout(600);
	await canvas.click({ position: clickB });
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	const intermediatePin = await guessPin.boundingBox();
	if (!intermediatePin) throw new Error("Guess pin is not visible after the first double-click tap");
	expect(Math.abs(intermediatePin.x + intermediatePin.width / 2 - (bounds.x + clickB.x))).toBeLessThan(3);
	expect(Math.abs(intermediatePin.y + intermediatePin.height - (bounds.y + clickB.y))).toBeLessThan(3);
	const zoomBeforeDoubleClick = Number(await mapContainer.getAttribute("data-zoom"));
	const doubleClickX = bounds.x + doubleClickPosition.x;
	const doubleClickY = bounds.y + doubleClickPosition.y;
	await page.mouse.move(doubleClickX, doubleClickY);
	await page.mouse.down();
	await page.mouse.up();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	const intermediateDoubleClickPin = await guessPin.boundingBox();
	if (!intermediateDoubleClickPin) throw new Error("Guess pin is not visible after the first double-click tap");
	expect(Math.abs(intermediateDoubleClickPin.x + intermediateDoubleClickPin.width / 2 - doubleClickX)).toBeLessThan(3);
	expect(Math.abs(intermediateDoubleClickPin.y + intermediateDoubleClickPin.height - doubleClickY)).toBeLessThan(3);
	await page.mouse.down({ clickCount: 2 });
	await page.mouse.up({ clickCount: 2 });
	await expect.poll(async () => Number(await mapContainer.getAttribute("data-zoom"))).toBeGreaterThan(zoomBeforeDoubleClick);
	const finalPin = await guessPin.boundingBox();
	if (!finalPin) throw new Error("Guess pin disappeared after double-click zoom");
	expect(Math.abs(finalPin.x + finalPin.width / 2 - (bounds.x + doubleClickPosition.x))).toBeLessThan(3);
	expect(Math.abs(finalPin.y + finalPin.height - (bounds.y + doubleClickPosition.y))).toBeLessThan(3);

	for (let round = 1; round <= 5; round++) {
		await expect(page.locator(".game-heading__round")).toHaveText(`Kerk ${round} van 5`, { useInnerText: true });
		const submit = page.getByRole("button", { name: "Bevestig je gok" });
		if (round !== 1) await expect(submit).toBeDisabled();
		if (round !== 1) await map.click({ position: { x: 180 + round * 4, y: 170 + round * 3 } });
		await expect(submit).toBeEnabled();
		await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
		await submit.click();
		await expect(page.getByText("Je zocht naar")).toBeVisible();
		expect(await mapCanvas.evaluate((element) =>
			element.isConnected && element === document.querySelector(".game-map .maplibregl-canvas"),
		)).toBe(true);
		await expect(map.locator(".game-map__answer-pin")).toHaveCount(1);
		await expect(map.locator(".game-map__custom-distance")).toBeVisible();
		expect(submissions).toBe(round);
		if (round === 1) {
			await page.waitForTimeout(900);
			const pinBeforePan = await guessPin.boundingBox();
			const revealMapBounds = await map.boundingBox();
			if (!pinBeforePan || !revealMapBounds) throw new Error("Reveal map markers are not visible");
			const panX = revealMapBounds.x + revealMapBounds.width / 2;
			const panY = revealMapBounds.y + revealMapBounds.height / 2;
			await page.mouse.move(panX, panY);
			await page.mouse.down();
			await page.mouse.move(panX + 55, panY + 25, { steps: 4 });
			await page.mouse.up();
			await expect.poll(async () => {
				const pinAfterPan = await guessPin.boundingBox();
				return pinAfterPan ? Math.abs(pinAfterPan.x - pinBeforePan.x) : 0;
			}).toBeGreaterThan(20);
			await canvas.dblclick({ position: { x: 300, y: 200 } });
			await expect(guessPin).toHaveCount(1);
			expect(submissions).toBe(1);
		}
		if (round < 5) {
			await page.getByRole("button", { name: "Volgende kerk" }).click();
			await expect(page.getByRole("heading", { name: "Waar staat deze kerk?" })).toBeVisible();
			expect(await mapCanvas.evaluate((element) =>
				element.isConnected && element === document.querySelector(".game-map .maplibregl-canvas"),
			)).toBe(true);
			await expect(map.locator(".game-map__custom-pin")).toHaveCount(0);
		}
	}
	await page.getByRole("button", { name: "Bekijk je resultaat" }).click();
	await expect(page).toHaveURL(/\/resultaat$/);
	await expect(page.locator(".result-row")).toHaveCount(5);
	await expect(page.locator(".results-map__marker--guess")).toHaveCount(5);
	await expect(page.locator(".results-map__marker--answer")).toHaveCount(5);
	await page.getByRole("button", { name: "Bekijk ronde 3" }).click();
	await expect(page.getByRole("button", { name: "Bekijk ronde 3" })).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator(".result-detail")).toContainText("Ronde 3:");
	await expect(page.locator(".results-map__marker.is-muted")).toHaveCount(8);
	await page.getByRole("button", { name: "Toon alle rondes" }).click();
	await expect(page.locator(".results-map__marker.is-muted")).toHaveCount(0);
	await page.reload();
	await expect(page.locator(".result-row")).toHaveCount(5);
	await page.goto("/raad");
	await expect(page).toHaveURL(/\/resultaat$/);
	await expect(page.locator(".result-row")).toHaveCount(5);
});

test("archive errors show retry while coordinate entry remains usable", async ({ page }) => {
	await page.route("http://127.0.0.1:8088/netherlands.pmtiles", (route) =>
		route.fulfill({
			status: 503,
			contentType: "text/plain",
			headers: { "access-control-allow-origin": "*" },
			body: "Archive unavailable",
		}),
	);
	await page.goto("/raad");
	await expect(page.getByRole("alert")).toContainText("De historische kaart of de kaarttegels konden niet worden geladen", { timeout: 30_000 });
	const retry = page.getByRole("button", { name: "Kaart opnieuw proberen" });
	await expect(retry).toBeVisible();
	await retry.click();
	await expect(page.getByRole("alert")).toContainText("De historische kaart of de kaarttegels konden niet worden geladen");

	await page.getByText("Marker plaatsen met coördinaten").click();
	await page.getByLabel("Breedtegraad").fill("52");
	await page.getByLabel("Lengtegraad").fill("5");
	await page.getByRole("button", { name: "Plaats marker" }).click();
	await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
	expect(JSON.parse(await page.evaluate(() =>
		localStorage.getItem("kerkrader.daily-draft.v2"),
	)).coordinates).toEqual({ lat: 52, lng: 5 });
});

for (const viewport of [{ width: 360, height: 800 }, { width: 800, height: 360 }, { width: 768, height: 1024 }]) {
	test(`responsive gameplay at ${viewport.width}x${viewport.height}`, async ({ page }) => {
		const archive = makeRepresentativePmtiles();
		await page.setViewportSize(viewport);
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.route("http://127.0.0.1:8088/netherlands.pmtiles", async (route) => {
			const match = /^bytes=(\d+)-(\d+)$/.exec(route.request().headers().range || "");
			if (!match) return route.fulfill({ status: 200, body: archive, headers: { "access-control-allow-origin": "*" } });
			const start = Number(match[1]);
			const end = Math.min(Number(match[2]), archive.length - 1);
			await route.fulfill({
				status: 206,
				body: archive.subarray(start, end + 1),
				headers: {
					"access-control-allow-origin": "*",
					"access-control-expose-headers": "Accept-Ranges, Content-Range, Content-Length",
					"content-range": `bytes ${start}-${end}/${archive.length}`,
					"accept-ranges": "bytes",
				},
			});
		});
		await page.goto("/raad");
		const map = page.locator(".game-map .maplibregl-map");
		const canvas = map.locator(".maplibregl-canvas");
		await expect(canvas).toBeVisible();
		await canvas.evaluate((element) => { window.originalGameCanvas = element; });
		const toggle = page.getByRole("button", { name: "Vergroot kaart" });
		await toggle.click();
		await expect(page.getByRole("button", { name: "Verklein kaart" })).toHaveAttribute("aria-pressed", "true");
		await expect(page.locator(".game-clue")).toBeHidden();
		await expect(map.locator(".maplibregl-ctrl-attrib")).toBeVisible();
		await expect.poll(() => canvas.evaluate((element) =>
			element.clientWidth === element.closest(".game-map__custom").clientWidth && element.clientHeight === element.closest(".game-map__custom").clientHeight,
		)).toBe(true);
		if (viewport.width === 360) {
			await canvas.scrollIntoViewIfNeeded();
			const box = await canvas.boundingBox();
			const x = box.x + box.width / 2;
			const y = box.y + box.height / 2;
			const scrollY = await page.evaluate(() => window.scrollY);
			const client = await page.context().newCDPSession(page);
			await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
			await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 50, y: y + 40, id: 1 }] });
			await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
			expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
			await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x - 30, y, id: 1 }, { x: x + 30, y, id: 2 }] });
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 60, y, id: 1 }, { x: x + 60, y, id: 2 }] });
			await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeDisabled();
			expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
			await client.send("Emulation.setTouchEmulationEnabled", { enabled: false });
			await client.detach();
		}
		await canvas.click({ position: { x: 100, y: 100 } });
		await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
		await page.getByRole("button", { name: "Verklein kaart" }).click();
		await expect(page.locator(".game-clue")).toBeVisible();
		await expect(map.locator(".game-map__guess-pin")).toHaveCount(1);
		await page.getByRole("button", { name: "Vergroot de kerkfoto" }).click();
		await expect(page.getByRole("dialog", { name: "Vergrote kerkfoto" })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("button", { name: "Vergroot de kerkfoto" })).toBeFocused();
		await expect(page.getByRole("button", { name: "Bevestig je gok" })).toBeEnabled();
		const rounds = viewport.width === 360 ? 5 : 1;
		for (let round = 1; round <= rounds; round++) {
			await expect(page.locator(".game-heading__round")).toHaveText(`Kerk ${round} van 5`, { useInnerText: true });
			if (round > 1) await canvas.click({ position: { x: 100, y: 100 } });
			await page.getByRole("button", { name: "Bevestig je gok" }).click();
			await expect(map.locator(".game-map__answer-pin")).toHaveCount(1);
			await page.getByRole("button", { name: "Vergroot kaart" }).click();
			await expect(page.getByRole("button", { name: "Verklein kaart" })).toHaveAttribute("aria-pressed", "true");
			await expect(map.locator(".game-map__answer-pin")).toHaveCount(1);
			await expect(map.locator(".maplibregl-ctrl-attrib")).toBeVisible();
			await expect.poll(() => canvas.evaluate((element) =>
				element.clientHeight === element.closest(".game-map__custom").clientHeight,
			)).toBe(true);
			await expect.poll(() => canvas.evaluate((element) => {
				const box = element.getBoundingClientRect();
				return [...element.closest(".game-map__custom").querySelectorAll(".game-map__guess-pin, .game-map__answer-pin")].every((pin) => {
					const bounds = pin.getBoundingClientRect();
					return bounds.left >= box.left && bounds.top >= box.top && bounds.right <= box.right && bounds.bottom <= box.bottom;
				});
			})).toBe(true);
			await page.getByRole("button", { name: "Verklein kaart" }).click();
			expect(await canvas.evaluate((element) => element === window.originalGameCanvas)).toBe(true);
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
			if (round < rounds) await page.getByRole("button", { name: "Volgende kerk" }).click();
		}
		if (rounds === 5) {
			await page.getByRole("button", { name: "Bekijk je resultaat" }).click();
			await expect(page.locator(".result-row")).toHaveCount(5);
		}
	});
}
