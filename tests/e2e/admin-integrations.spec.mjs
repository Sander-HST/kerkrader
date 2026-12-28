import { expect, test } from "@playwright/test";

const endpoint = "/api/admin/integrations/research/tokens";
const tokenId = "kri_abcdefghijklmnopqrstuv";
const secret = `${tokenId}.test-secret-not-a-real-credential`;
const csrf = "test-csrf-token";

test("admin can issue, copy once, and revoke a research token", async ({ page }) => {
	let record = null;
	let requests = [];
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (value) => { window.copiedTestToken = value; } },
		});
	});
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname === "/api/admin/session") {
			await route.fulfill({ json: { identity: { email: "admin@example.test", name: "Admin" }, csrfToken: csrf, expiresAt: Date.now() + 600000 } });
		} else if (url.pathname === endpoint && request.method() === "GET") {
			await route.fulfill({ json: { items: record ? [record] : [], nextCursor: null } });
		} else if (url.pathname === endpoint && request.method() === "POST") {
			requests.push({ method: "POST", headers: request.headers(), body: request.postDataJSON() });
			record = {
				id: tokenId, name: "Lokale client", scopes: ["churches:read", "research:write"],
				createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z", revokedAt: null,
			};
			await route.fulfill({ status: 201, json: { ...record, token: secret, notice: "Save this token now." } });
		} else if (url.pathname === `${endpoint}/${tokenId}` && request.method() === "DELETE") {
			requests.push({ method: "DELETE", headers: request.headers() });
			record.revokedAt = "2026-01-02T00:00:00.000Z";
			await route.fulfill({ json: { id: tokenId, revokedAt: record.revokedAt } });
		} else {
			await route.abort();
		}
	});

	await page.goto("/admin/integraties");
	await expect(page.getByRole("heading", { name: "Onderzoeksintegraties" })).toBeVisible();
	await expect(page.getByText("Er zijn nog geen onderzoekstokens aangemaakt.")).toBeVisible();
	await page.getByLabel("Naam", { exact: true }).fill("  Lokale client  ");
	await expect(page.getByRole("button", { name: "Token aanmaken" })).toBeDisabled();
	await page.getByLabel("Kerken lezen").check();
	await page.getByLabel("Onderzoek opslaan").check();
	await page.getByLabel("Geldigheid").selectOption("7");
	await page.getByRole("button", { name: "Token aanmaken" }).click();
	await expect(page.getByLabel("Geheime waarde")).toHaveValue(secret);
	await expect(page.getByText("Het wordt daarna niet meer getoond.")).toBeVisible();
	expect(requests[0].headers["x-csrf-token"]).toBe(csrf);
	expect(requests[0].body).toEqual({ name: "Lokale client", scopes: ["churches:read", "research:write"], expiresInDays: 7 });

	await page.getByRole("button", { name: "Kopiëren" }).click();
	await expect(page.getByRole("button", { name: "Gekopieerd" })).toBeVisible();
	expect(await page.evaluate(() => window.copiedTestToken)).toBe(secret);
	await page.reload();
	await expect(page.getByLabel("Geheime waarde")).toHaveCount(0);
	const tokenCard = page.locator("article").filter({ hasText: "Lokale client" });
	await expect(tokenCard.getByText("Actief", { exact: true })).toBeVisible();
	page.once("dialog", (dialog) => dialog.dismiss());
	await tokenCard.getByRole("button", { name: "Intrekken" }).click();
	expect(requests).toHaveLength(1);
	page.once("dialog", (dialog) => dialog.accept());
	await tokenCard.getByRole("button", { name: "Intrekken" }).click();
	await expect(tokenCard.getByText("Ingetrokken", { exact: true })).toBeVisible();
	await expect(tokenCard.getByRole("button", { name: "Intrekken" })).toHaveCount(0);
	expect(requests[1].method).toBe("DELETE");
	expect(requests[1].headers["x-csrf-token"]).toBe(csrf);
});

test("token pagination, unknown metadata and API errors are shown safely", async ({ page }) => {
	let failIssue = true;
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname === "/api/admin/session") {
			await route.fulfill({ json: { identity: { email: "admin@example.test", name: "Admin" }, csrfToken: csrf, expiresAt: Date.now() + 600000 } });
		} else if (url.pathname === endpoint && request.method() === "GET") {
			const second = url.searchParams.get("cursor") === "next";
			await route.fulfill({ json: {
				items: second ? [{ id: "second", name: "Onbekend token", scopes: [], createdAt: null, expiresAt: null, revokedAt: null }] : [],
				nextCursor: second ? null : "next",
			} });
		} else if (url.pathname === endpoint && request.method() === "POST" && failIssue) {
			failIssue = false;
			await route.fulfill({ status: 503, json: { statusMessage: "Sensitive backend failure" } });
		} else {
			await route.abort();
		}
	});

	await page.goto("/admin/integraties");
	await page.getByRole("button", { name: "Meer laden" }).click();
	const card = page.locator("article").filter({ hasText: "Onbekend token" });
	await expect(card.getByText("Status onbekend")).toBeVisible();
	await expect(card.getByText("Aangemaakt: Onbekend")).toBeVisible();
	await expect(card.getByText("Verloopt: Onbekend")).toBeVisible();
	await page.getByLabel("Naam", { exact: true }).fill("Test");
	await page.getByLabel("Kerken lezen").check();
	await page.getByRole("button", { name: "Token aanmaken" }).click();
	await expect(page.getByRole("alert")).toHaveText("Het token kon niet worden aangemaakt.");
	await expect(page.getByText("Sensitive backend failure")).toHaveCount(0);
});
