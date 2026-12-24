export const CHURCH_PLACEHOLDER_IMAGE = "/images/church-placeholder.svg";

const CHURCH_MEDIA_KEY_PATTERN =
	/^media\/churches\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/(?:original|thumbnail)\.webp$/i;

export function resolveMediaUrl(
	baseUrl: string,
	mediaKey: string | null | undefined,
): string {
	if (!mediaKey || !CHURCH_MEDIA_KEY_PATTERN.test(mediaKey)) {
		return CHURCH_PLACEHOLDER_IMAGE;
	}

	const base = baseUrl.trim();
	if (!base) return CHURCH_PLACEHOLDER_IMAGE;

	return `${base.replace(/\/+$/, "")}/${mediaKey}`;
}
