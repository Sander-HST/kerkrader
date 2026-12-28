import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { once } from "node:events";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { chromium } from "playwright";

test("generated editor shell hydrates at new and existing church deep links", async (t) => {
	const root = resolve(".output/static/public");
	const source = await readFile("infra/cloudfront-pretty-urls.js", "utf8");
	const rewrite = runInNewContext(`${source}\nhandler`);
	const server = createServer(async (req, res) => {
		const uri = new URL(req.url, "http://localhost").pathname;
		const path = resolve(root, "." + rewrite({ request: { uri } }).uri);
		if (!path.startsWith(root + sep)) {
			res.writeHead(400).end();
			return;
		}
		try {
			const body = await readFile(path);
			const type = {
				".html": "text/html",
				".js": "text/javascript",
				".css": "text/css",
				".json": "application/json",
			}[extname(path)] || "application/octet-stream";
			res.writeHead(200, { "content-type": type }).end(body);
		} catch {
			res.writeHead(404).end();
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => new Promise((resolveClose) => server.close(resolveClose)));

	const browser = await chromium.launch({
		headless: true,
		...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
	});
	t.after(() => browser.close());
	const page = await browser.newPage();
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route("**/api/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/api/admin/session") {
			await route.fulfill({ json: { identity: { email: "admin@example.test", name: "Admin" }, csrfToken: "test", expiresAt: Date.now() + 600000 } });
		} else if (path === "/api/admin/churches/church-123") {
			await route.fulfill({ json: {
				id: "church-123", name: "Testkerk", place: "Test", country: "Nederland",
				coordinates: { lat: 52, lng: 5 }, tags: [], photos: [], status: "draft", version: 1,
			} });
		} else {
			await route.fulfill({ status: 404 });
		}
	});
	await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
	const base = `http://127.0.0.1:${server.address().port}`;
	for (const [path, heading] of [["/admin/kerken/nieuw", "Nieuwe kerk"], ["/admin/kerken/church-123?version=1", "Kerk bewerken"]]) {
		const response = await page.goto(base + path);
		assert.equal(response.status(), 200);
		try {
			await page.getByRole("heading", { name: heading, exact: true }).waitFor({ timeout: 10000 });
		} catch (error) {
			throw new Error(`Failed at ${page.url()}: ${(await page.locator("body").innerText()).slice(0, 1000)}; errors: ${errors.join("; ")}`, { cause: error });
		}
		if (path.includes("church-123")) {
			await page.waitForFunction(() => [...document.querySelectorAll("input")].some((input) => input.value === "Testkerk"));
			assert.equal(new URL(page.url()).search, "?version=1");
		}
		await page.reload();
		await page.getByRole("heading", { name: heading, exact: true }).waitFor();
	}
	assert.deepEqual(errors, []);
});
