export interface ActiveArchivePointer {
	schema_version: number;
	version: string;
	manifest: string;
	archive: string;
	sha256: string;
	size_bytes: number;
}

interface ArchiveManifest {
	schema_version: number;
	version: string;
	archive: {
		path: string;
		content_type: string;
		size_bytes: number;
		sha256: string;
	};
	tile_schema: {
		version: string;
		layers: string[];
	};
}

const REQUIRED_LAYERS = [
	"water", "coastline", "waterways", "landuse", "roads", "rail", "settlements",
	"buildings", "churches", "boundaries", "place_labels", "street_labels", "church_labels",
];

async function manifestRequest(
	url: string,
	cache: RequestCache,
	request: typeof fetch,
): Promise<Response> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 10_000);
	try {
		return await request(url, { cache, signal: controller.signal });
	} finally {
		clearTimeout(timeout);
	}
}

export async function resolveArchiveUrl(
	archiveUrl: string,
	manifestUrl: string,
	request: typeof fetch = fetch,
): Promise<string> {
	if (!manifestUrl) {
		if (!archiveUrl) throw new Error("Geen kaartarchief ingesteld.");
		return archiveUrl;
	}

	const activeUrl = new URL(manifestUrl, globalThis.location?.href ?? "http://localhost/");
	const pointerResponse = await manifestRequest(activeUrl.href, "no-store", request);
	if (!pointerResponse.ok) throw new Error(`Actieve kaartmanifest niet bereikbaar (${pointerResponse.status}).`);
	const pointer = await pointerResponse.json() as ActiveArchivePointer;
	if (pointer.schema_version !== 1 || !pointer.version || !pointer.manifest
		|| !pointer.archive || !/^[a-f0-9]{64}$/.test(pointer.sha256)
		|| !Number.isSafeInteger(pointer.size_bytes) || pointer.size_bytes <= 0) {
		throw new Error("De actieve kaartmanifest heeft een onbekende versie of is ongeldig.");
	}

	const versionManifestAddress = new URL(pointer.manifest, activeUrl);
	if (versionManifestAddress.origin !== activeUrl.origin) {
		throw new Error("De kaartmanifest verwijst naar een andere kaartserver.");
	}
	const versionManifestUrl = versionManifestAddress.href;
	const versionResponse = await manifestRequest(versionManifestUrl, "force-cache", request);
	if (!versionResponse.ok) throw new Error(`Versie-manifest niet bereikbaar (${versionResponse.status}).`);
	const manifest = await versionResponse.json() as ArchiveManifest;
	if (manifest.schema_version !== 1 || manifest.version !== pointer.version
		|| manifest.archive?.path !== pointer.archive
		|| manifest.archive?.content_type !== "application/vnd.pmtiles"
		|| manifest.archive?.size_bytes !== pointer.size_bytes
		|| manifest.archive?.sha256 !== pointer.sha256
		|| manifest.tile_schema?.version !== "1.0.0"
		|| !Array.isArray(manifest.tile_schema?.layers)
		|| REQUIRED_LAYERS.some((layer) => !manifest.tile_schema.layers.includes(layer))) {
		throw new Error("De kaartmanifest is niet compatibel met deze versie van Kerkrader.");
	}
	const archiveAddress = new URL(manifest.archive.path, activeUrl);
	if (archiveAddress.origin !== activeUrl.origin || !archiveAddress.pathname.startsWith("/maps/tiles/")) {
		throw new Error("De kaartmanifest verwijst naar een ongeldig archiefpad.");
	}
	return archiveAddress.href;
}
