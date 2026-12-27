import { test, expect } from "@playwright/test";

const image = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="teal"/></svg>';

test("photo viewer preserves the guess and handles failure, navigation and round changes", async ({ page }) => {
	await page.route("https://server.arcgisonline.com/**", (route) => route.fulfill({ status: 204 }));
	let firstUrl;
	let firstAttempts = 0;
	let releaseNext;
	const nextImage = new Promise((resolve) => { releaseNext = resolve; });
	await page.route("**/media/churches/**", async (route) => {
		const url = route.request().url();
		firstUrl ??= url;
		if (url === firstUrl && ++firstAttempts === 1) {
			await route.abort();
		} else {
			if (url !== firstUrl) await nextImage;
			await route.fulfill({ status: 200, contentType: "image/svg+xml", body: image });
		}
	});

	await page.goto("/raad");
	const photo = page.locator(".game-clue .church-photo");
	await expect(photo.getByText("De foto kon niet worden geladen.")).toBeVisible();
	await photo.getByRole("button", { name: "Probeer opnieuw" }).click();
	await expect(photo.locator("img")).toHaveAttribute("src", /thumbnail\.webp$/);
	await expect(photo.getByText("De foto kon niet worden geladen.")).toBeHidden();

	await page.getByText("Marker plaatsen met coördinaten").click();
	await page.getByLabel("Breedtegraad").fill("52");
	await page.getByLabel("Lengtegraad").fill("5");
	await page.getByRole("button", { name: "Plaats marker" }).click();
	const submit = page.getByRole("button", { name: "Bevestig je gok" });
	await expect(submit).toBeEnabled();

	const opener = photo.getByRole("button", { name: "Vergroot de kerkfoto" });
	await opener.dblclick();
	const viewer = page.getByRole("dialog", { name: "Vergrote kerkfoto" });
	await expect(viewer).toBeVisible();
	await viewer.getByRole("button", { name: "Foto inzoomen" }).click();
	await viewer.getByRole("button", { name: "Foto inzoomen" }).click();
	const view = viewer.getByLabel("Foto verplaatsen");
	const viewerImage = view.locator("img");
	const before = await viewerImage.getAttribute("style");
	await view.focus();
	await page.keyboard.press("ArrowRight");
	await expect(viewerImage).not.toHaveAttribute("style", before);
	await viewer.getByRole("button", { name: "Herstel beeld" }).click();
	await expect(viewer).toContainText("100%");
	await page.keyboard.press("Escape");
	await expect(viewer).toBeHidden();
	await expect(opener).toBeFocused();
	await expect(submit).toBeEnabled();

	await photo.locator("img").evaluate((element) => { window.previousChurchPhoto = element; });
	await submit.click();
	await page.getByRole("button", { name: "Volgende kerk" }).click();
	await expect(photo.getByText("Foto laden…")).toBeVisible();
	await expect(photo.locator("img")).not.toHaveAttribute("src", firstUrl);
	await page.evaluate(() => {
		window.previousChurchPhoto.dispatchEvent(new Event("error"));
		window.previousChurchPhoto.dispatchEvent(new Event("load"));
	});
	await expect(photo.getByText("Foto laden…")).toBeVisible();
	releaseNext();
	await expect(photo.getByText("Foto laden…")).toBeHidden();
	await expect(photo.locator("img")).toHaveAttribute("src", /thumbnail\.webp$/);
});

test("viewer remains usable on a reduced-motion mobile viewport", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.route("https://server.arcgisonline.com/**", (route) => route.fulfill({ status: 204 }));
	await page.route("**/media/churches/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: image }));
	await page.goto("/raad");
	const opener = page.getByRole("button", { name: "Vergroot de kerkfoto" });
	await opener.click();
	const viewer = page.getByRole("dialog", { name: "Vergrote kerkfoto" });
	await expect(viewer).toBeVisible();
	const box = await viewer.getByLabel("Foto verplaatsen").boundingBox();
	const client = await page.context().newCDPSession(page);
	await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
	const y = box.y + box.height / 2;
	const x = box.x + box.width / 2;
	await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x - 40, y, id: 1 }, { x: x + 40, y, id: 2 }] });
	await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 80, y, id: 1 }, { x: x + 80, y, id: 2 }] });
	await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await expect(viewer).not.toContainText("100%");
	await viewer.getByRole("button", { name: "Sluiten" }).click();
	await expect(opener).toBeFocused();
	await expect(page.locator(".game-clue img")).toHaveCSS("animation-name", "none");
});
