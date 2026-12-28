import { test, expect } from "@playwright/test";

const date = "2026-03-29";
const rounds = [10, 4, 4, 0, 100].map((distanceKm, index) => ({
	churchId: `secret-id-${index}`,
	churchName: `Verborgen kerk ${index + 1}`,
	location: "Verborgen plaats",
	correctCoordinates: { lat: 51, lng: 4 },
	distanceKm,
	score: index === 3 ? 700 : 900,
	historicalDescription: "Verborgen geschiedenis",
}));
const result = { challengeDate: date, totalScore: 4321, maxScore: 5000, rounds };
const session = {
	challengeId: date,
	challengeDate: date,
	churchIds: rounds.map((round) => round.churchId),
	state: "completed",
	roundIndex: 4,
	draftGuess: null,
	rounds: rounds.map((round) => ({
		churchId: round.churchId,
		guess: { coordinates: { lat: 52, lng: 5 }, submittedAt: "2026-03-29T12:00:00Z" },
		result: round,
	})),
	totalScore: 4321,
	startedAt: "2026-03-29T12:00:00Z",
	completedAt: "2026-03-29T12:10:00Z",
};

async function mockGame(page, activeSession = session) {
	await page.route("**/api/daily", (route) => route.fulfill({ json: { id: date, date, churchIds: session.churchIds } }));
	await page.route("**/api/game", (route) => route.fulfill({ json: { session: activeSession, prompt: null } }));
	await page.route("**/api/game/result", (route) => route.fulfill({ json: result }));
}

test("result statistics, sharing and rollover remain safe on mobile and refresh", async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await page.clock.install({ time: new Date("2026-03-29T21:50:00Z") });
	await mockGame(page);
	await page.addInitScript(() => {
		window.sharedPayload = null;
		Object.defineProperty(navigator, "share", { configurable: true, value: async (payload) => { window.sharedPayload = payload; } });
	});
	await page.goto("/resultaat");
	await expect(page.locator(".result-row")).toHaveCount(5);
	await expect(page.getByText("Gemiddelde afstand:", { exact: false })).toContainText("23,6 km");
	await expect(page.getByText("Gemiddelde afstand:", { exact: false })).toContainText("kerk 2");
	await expect(page.locator(".result-row__distance").first()).toBeVisible();
	await page.getByRole("button", { name: "Bekijk ronde 3" }).click();
	await expect(page.locator(".result-detail")).toContainText("Verborgen kerk 3");
	await page.locator(".results-actions button").first().click();
	await expect(page.getByRole("status").filter({ hasText: "Je score is gedeeld." })).toBeVisible();
	const payload = await page.evaluate(() => JSON.stringify(window.sharedPayload));
	expect(payload).toContain("2026-03-29");
	expect(payload).toContain("https://kerkrader.nl");
	for (const secret of ["Verborgen", "secret-id", "52", "51", "2026-03-29T"]) expect(payload).not.toContain(secret);
	await page.evaluate(() => {
		Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.copiedText = text; } } });
	});
	await page.locator(".results-actions button").first().click();
	await expect(page.getByRole("status").filter({ hasText: "staat op je klembord" })).toBeVisible();
	expect(await page.evaluate(() => window.copiedText)).toContain("https://kerkrader.nl");
	await page.evaluate(() => {
		Object.defineProperty(navigator, "share", { configurable: true, value: async () => { throw new Error("failed"); } });
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("failed"); } } });
	});
	await page.locator(".results-actions button").first().click();
	await expect(page.getByLabel("Kopieer deze tekst zelf:")).toHaveValue(/Kerkrader\.nl/);
	await expect(page.getByRole("status").filter({ hasText: "Delen of kopiëren lukte niet." })).toBeVisible();
	await page.reload();
	await expect(page.locator(".result-row")).toHaveCount(5);
	await page.clock.pauseAt(new Date("2026-03-29T21:59:58Z"));
	await expect(page.locator(".countdown")).toContainText("00:00:02");
	await page.clock.fastForward("00:02");
	await expect(page.locator(".countdown")).toContainText("De nieuwe speeldag is begonnen");
	await page.route("**/api/daily", (route) => route.fulfill({ status: 503, json: {} }));
	await page.clock.fastForward("00:30");
	await expect(page.getByText("De uitdaging is tijdelijk niet beschikbaar. Probeer het later opnieuw.")).toBeVisible();
});

test("an incomplete session cannot display completed results", async ({ page }) => {
	await page.clock.install({ time: new Date("2026-03-29T12:00:00Z") });
	await mockGame(page, { ...session, state: "guessing" });
	let resultRequests = 0;
	page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/game/result") resultRequests++; });
	await page.goto("/resultaat");
	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator(".result-row")).toHaveCount(0);
	expect(resultRequests).toBe(0);
});
