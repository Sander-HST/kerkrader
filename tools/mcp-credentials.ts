import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

export class SafeError extends Error {}

type CredentialStore = { exists: () => boolean; load: () => unknown };

function validateOrigin(mode: string, raw: string) {
	let origin: URL;
	try { origin = new URL(raw); } catch { throw new SafeError("Invalid research origin configuration."); }
	if (!/^https?:\/\/[^/?#\\]+\/?$/i.test(raw) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
		(mode === "local" && !(origin.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(origin.hostname))) ||
		(mode === "production" && origin.protocol !== "https:") ||
		(mode !== "local" && mode !== "production")) {
		throw new SafeError("Research origin must be loopback HTTP in local mode or an explicit HTTPS origin in production mode.");
	}
	if (mode === "local" && origin.hostname === "localhost") origin.hostname = "127.0.0.1";
	return origin.origin;
}

function validToken(token: unknown): token is string {
	return typeof token === "string" && token.length <= 1024 && /^kri_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

export function windowsCredentialStore(): CredentialStore {
	return {
		exists() {
			if (process.platform !== "win32") return false;
			const local = process.env.LOCALAPPDATA;
			if (!local || !isAbsolute(local)) throw new SafeError("Research credential storage is unavailable.");
			try { lstatSync(join(local, "Kerkrader", "mcp-credential.dat")); return true; }
			catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
				throw new SafeError("Research credential storage is unavailable.");
			}
		},
		load() {
			const scriptDir = dirname(resolve(process.argv[1]));
			const helper = basename(process.argv[1]) === "mcp-server.ts"
				? resolve(scriptDir, "../plugins/kerkrader-local/mcp-credentials.ps1")
				: join(scriptDir, "mcp-credentials.ps1");
			const systemRoot = process.env.SystemRoot;
			if (!systemRoot || !isAbsolute(systemRoot)) throw new Error();
			const powershell = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
			const result = spawnSync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", helper, "-Action", "Read"], {
				encoding: "utf8", windowsHide: true, timeout: 8000, maxBuffer: 16384, stdio: ["ignore", "pipe", "pipe"],
			});
			if (result.error || result.status !== 0) throw new Error();
			return JSON.parse(result.stdout);
		},
	};
}

export function loadConfiguration(env: NodeJS.ProcessEnv, store: CredentialStore) {
	const source = env.KERKRADER_RESEARCH_CREDENTIAL_SOURCE || "stored";
	const exists = store.exists();
	if (source === "environment") {
		if (exists) throw new SafeError("Remove the stored research credential before using environment credentials.");
		const mode = env.KERKRADER_RESEARCH_MODE || "local";
		const raw = env.KERKRADER_RESEARCH_ORIGIN || (mode === "local" ? "http://127.0.0.1:3000" : "");
		const origin = validateOrigin(mode, raw);
		const binding = env.KERKRADER_RESEARCH_TOKEN_ORIGIN;
		const token = env.KERKRADER_RESEARCH_TOKEN;
		if (!binding || validateOrigin(mode, binding) !== origin || !validToken(token)) throw new SafeError("Research environment credential or origin binding is invalid.");
		return { origin, token };
	}
	if (source !== "stored" || env.KERKRADER_RESEARCH_TOKEN !== undefined ||
		env.KERKRADER_RESEARCH_TOKEN_ORIGIN !== undefined || env.KERKRADER_RESEARCH_MODE !== undefined ||
		env.KERKRADER_RESEARCH_ORIGIN !== undefined || !exists) {
		throw new SafeError("Research credential configuration is missing or conflicting. Clear conflicting environment variables and run npm run mcp:setup.");
	}
	try {
		const data: unknown = store.load();
		if (!data || typeof data !== "object" || !("mode" in data) || !("origin" in data) || !("token" in data) ||
			typeof data.mode !== "string" || typeof data.origin !== "string" || !validToken(data.token)) throw new Error();
		const origin = validateOrigin(data.mode, data.origin);
		if (origin !== data.origin) throw new Error();
		return { origin, token: data.token };
	} catch { throw new SafeError("Research credential could not be loaded. Check Windows script policy or run npm run mcp:setup with the same Windows account."); }
}
