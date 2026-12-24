export function isDevGameResetEnabled(
	development: boolean,
	enabled: boolean,
	local: boolean,
	endpoint: string,
): boolean {
	if (!development || !enabled || !local) return false;
	const url = new URL(endpoint);
	return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
