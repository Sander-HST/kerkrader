import { execFileSync } from "node:child_process";
import { test } from "@playwright/test";

test("admin photo and publication flow reaches an anonymous five-round player", () => {
	execFileSync(process.execPath, ["--experimental-strip-types", "--test", "tests/admin-auth.integration.test.mjs"], {
		env: { ...process.env, ADMIN_BROWSER_E2E: "true", NUXT_IGNORE_LOCK: "1" },
		stdio: "inherit",
		timeout: 180_000,
	});
});
