import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { processChurchPhoto } from "../server/utils/church-photo-processing.ts";
import sharp from "sharp";

const importBundle = await build({
	entryPoints: [resolve("server/utils/research-media-import.ts")],
	bundle: true,
	platform: "node",
	format: "esm",
	packages: "external",
	write: false,
	plugins: [{
		name: "research-media-import-test-dependencies",
		setup(builder) {
			builder.onResolve({
				filter: /(?:repositories\/churches|repositories\/media-cleanups|repositories\/research-integrations|church-media-storage|research-integration|research-catalog)$/,
			}, (args) => ({ path: args.path, namespace: "research-media-import-test" }));
			builder.onLoad({ filter: /.*/, namespace: "research-media-import-test" }, (args) => {
				const source = args.path.endsWith("repositories/churches")
					? "export const getChurchById = async (...args) => globalThis.researchMediaImportTest.getChurch(...args);"
					: args.path.endsWith("repositories/media-cleanups")
						? "export const savePendingMediaCleanup = async (...args) => globalThis.researchMediaImportTest.saveCleanup(...args);"
						: args.path.endsWith("repositories/research-integrations")
							? "export const transactResearchChurchWrite = async (...args) => globalThis.researchMediaImportTest.transact(...args);"
							: args.path.endsWith("church-media-storage")
								? "export const storeChurchPhoto = async (...args) => globalThis.researchMediaImportTest.storePhoto(...args);"
								: args.path.endsWith("research-integration")
									? "export const getIdempotentResult = async (...args) => undefined; export const hashResearchPayload = value => JSON.stringify(value); export const makeResearchIdempotencyRecord = (...args) => ({ args }); export const requireIdempotencyKey = value => value;"
									: "export const toResearchChurchView = church => ({ id: church.id, name: church.name, status: church.management.status, version: church.management.version });";
				return { contents: source, loader: "js" };
			});
			builder.onResolve({ filter: /^[^./]/ }, (args) =>
				args.path.startsWith("node:") ? undefined : { path: import.meta.resolve(args.path), external: true });
		},
	}],
});
const importer = await import(`data:text/javascript;base64,${Buffer.from(importBundle.outputFiles[0].contents).toString("base64")}`);
const {
	createResearchPhotoImport,
	isPublicIpv4,
	validateRemoteResponse,
	validateResearchMediaUrls,
	verifyCommonsLicenseEvidence,
	verifyCommonsFileEvidence,
} = importer;

const allowedLicense = {
	LicenseShortName: { value: "CC BY-SA 4.0" },
	LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
	Artist: { value: "<a href=\"https://commons.wikimedia.org/wiki/User:Sample\">Sample Author</a>" },
};

test("research import accepts only HTTPS file pages and original image URLs on Commons hosts", () => {
	const urls = validateResearchMediaUrls(
		"https://commons.wikimedia.org/wiki/File:Church.jpg",
		"https://upload.wikimedia.org/wikipedia/commons/a/a1/Church.jpg",
	);
	assert.equal(urls.title, "File:Church.jpg");
	assert.throws(() => validateResearchMediaUrls(
		"http://commons.wikimedia.org/wiki/File:Church.jpg",
		"https://upload.wikimedia.org/wikipedia/commons/a/a1/Church.jpg",
	));
	assert.throws(() => validateResearchMediaUrls(
		"https://commons.wikimedia.org.evil.test/wiki/File:Church.jpg",
		"https://upload.wikimedia.org/wikipedia/commons/a/a1/Church.jpg",
	));
	assert.throws(() => validateResearchMediaUrls(
		"https://commons.wikimedia.org/wiki/File:Church.jpg",
		"https://127.0.0.1/wikipedia/commons/a/a1/Church.jpg",
	));
	assert.throws(() => validateResearchMediaUrls(
		"https://commons.wikimedia.org:8443/wiki/File:Church.jpg",
		"https://upload.wikimedia.org/wikipedia/commons/a/a1/Church.jpg",
	));
});

test("Commons URL canonicalization accepts narrow tracking and rejects ambiguous or changing queries and paths", () => {
	const page = "https://commons.wikimedia.org/wiki/File:Church%20Square.jpg";
	const image = "https://upload.wikimedia.org/wikipedia/commons/a/a1/Church%20Square.jpg";
	assert.deepEqual(validateResearchMediaUrls(page, `${image}?utm_source=example&utm_medium=web&utm_campaign=test-1`), {
		sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Church_Square.jpg",
		imageUrl: image,
		title: "File:Church Square.jpg",
	});
	for (const suffix of [
		"?", "?width=300", "?download=1", "?utm_source=a&utm_source=b",
		"?utm_source=", "?utm_source=a%62", "?utm%5Fsource=test", "?utm_source=a+b",
		"?utm_source=a&", "?utm_source=a&utm_medium=b&width=10", "?utm_source=a?&width=300", "#",
	]) assert.throws(() => validateResearchMediaUrls(page, image + suffix), suffix);
	for (const suffix of ["?", "?utm_source=example", "#"]) {
		assert.throws(() => validateResearchMediaUrls(page + suffix, image), suffix);
	}
	assert.throws(() => validateResearchMediaUrls(page, `https:\\\\upload.wikimedia.org\\wikipedia\\commons\\a\\a1\\Church.jpg`));
	for (const path of [
		"/wikipedia/commons/thumb/a/a1/Church.jpg/100px-Church.jpg",
		"/wikipedia/commons/a/a1/../a1/Church.jpg",
		"/wikipedia/commons/a/a1/%2e%2e/a1/Church.jpg",
		"/wikipedia/commons/a/a1/Church%2fother.jpg",
		"/wikipedia/commons/a/a1/Church%5cother.jpg",
		"/wikipedia/commons/a/b1/Church.jpg",
	]) assert.throws(() => validateResearchMediaUrls(page, `https://upload.wikimedia.org${path}`), path);
	assert.throws(() => validateResearchMediaUrls(
		"https://commons.wikimedia.org/wiki/File:X/../File:Church.jpg", image,
	));
	assert.equal(validateResearchMediaUrls(page, image.replace("Church", "%43hurch")).imageUrl, image);
});

test("synthetic Commons evidence confirms the exact canonical source and original", () => {
	const input = validateResearchMediaUrls(
		"https://commons.wikimedia.org/wiki/File:Church_Square.jpg",
		"https://upload.wikimedia.org/wikipedia/commons/a/a1/Church%20Square.jpg?utm_source=example",
	);
	const info = {
		url: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Church%20Square.jpg",
		descriptionurl: "https://commons.wikimedia.org/wiki/File:Church%20Square.jpg",
		extmetadata: allowedLicense,
	};
	const payload = (imageinfo = info, title = "File:Church Square.jpg") => ({
		query: { pages: [{ title, imageinfo: [imageinfo] }] },
	});
	assert.equal(verifyCommonsFileEvidence(payload(), input), allowedLicense);
	for (const changed of [
		{ ...info, url: info.url.replace("Square", "Other") },
		{ ...info, url: `${info.url}?width=300` },
		{ ...info, url: info.url.replace("/commons/a/", "/commons/thumb/a/") },
		{ ...info, descriptionurl: `${info.descriptionurl}?oldid=1` },
		{ ...info, descriptionurl: info.descriptionurl.replace("Square", "Other") },
	]) assert.throws(() => verifyCommonsFileEvidence(payload(changed), input), /match Commons/);
	assert.throws(() => verifyCommonsFileEvidence(payload(info, "File:Other.jpg"), input), /verify this file/);
});

test("research import rejects private, link-local, reserved, and multicast IPv4 answers", () => {
	for (const address of [
		"0.0.0.1", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254",
		"172.16.0.1", "192.0.2.1", "192.168.0.1", "198.18.0.1", "203.0.113.1", "224.0.0.1",
	]) assert.equal(isPublicIpv4(address), false, address);
	assert.equal(isPublicIpv4("1.1.1.1"), true);
	assert.equal(isPublicIpv4("::1"), false);
});

test("research import rejects redirects, oversized responses, and compressed downloads", () => {
	assert.throws(() => validateRemoteResponse(302, undefined, undefined, 1024), /redirects/);
	assert.throws(() => validateRemoteResponse(200, "1025", undefined, 1024), /too large/);
	assert.throws(() => validateRemoteResponse(200, undefined, "gzip", 1024), /invalid response/);
	assert.doesNotThrow(() => validateRemoteResponse(200, "12", "identity", 1024));
});

test("research import requires Commons-confirmed reusable license and matching author", () => {
	assert.deepEqual(verifyCommonsLicenseEvidence(allowedLicense, {
		author: "Sample Author",
		licenseId: "CC BY-SA 4.0",
		licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
	}), {
		licenseId: "CC BY-SA 4.0",
		licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
	});
	assert.throws(() => verifyCommonsLicenseEvidence({}, {
		author: "Sample Author",
		licenseId: "CC BY-SA 4.0",
		licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
	}), /license/);
	assert.throws(() => verifyCommonsLicenseEvidence(allowedLicense, {
		author: "Different Author",
		licenseId: "CC BY-SA 4.0",
		licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
	}), /author/);
	assert.throws(() => verifyCommonsLicenseEvidence({
		...allowedLicense,
		LicenseShortName: { value: "All rights reserved" },
	}, {
		author: "Sample Author",
		licenseId: "All rights reserved",
		licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
	}), /license/);
});

test("supported Commons license slash variants canonicalize without accepting manipulated licenses", () => {
	for (const [licenseId, licenseUrl] of [
		["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"],
		["CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/"],
		["CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/"],
	]) {
		for (const metadataUrl of [licenseUrl, licenseUrl.slice(0, -1)]) {
			for (const requestedUrl of [licenseUrl, licenseUrl.slice(0, -1)]) {
				assert.deepEqual(verifyCommonsLicenseEvidence({
					...allowedLicense, LicenseShortName: { value: licenseId }, LicenseUrl: { value: metadataUrl },
				}, { author: "Sample Author", licenseId, licenseUrl: requestedUrl }), { licenseId, licenseUrl });
			}
		}
	}
	for (const url of [
		"https://creativecommons.org/licenses/by-sa/4.0/?x=1",
		"https://creativecommons.org/licenses/by-sa/4.0/#x",
		"https://creativecommons.org/licenses/by-sa/4.0//",
		"https://creativecommons.org/licenses/by-nc/4.0/",
	]) assert.throws(() => verifyCommonsLicenseEvidence(allowedLicense, {
		author: "Sample Author", licenseId: "CC BY-SA 4.0", licenseUrl: url,
	}), /license/);
});

test("import image validation rejects malformed decoded image bytes", async () => {
	await assert.rejects(processChurchPhoto(Buffer.from("not an image"), "image/png"));
});

const importBody = {
	sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Church.jpg",
	imageUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Church.jpg",
	author: "Sample Author",
	credit: "Sample Author, Wikimedia Commons",
	licenseId: "CC BY-SA 4.0",
	licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
	description: "A church viewed from the south.",
	version: 1,
	idempotencyKey: "commons-import-retry-0001",
};

function makeDraft() {
	return {
		id: "draft-import-one",
		name: "Import church",
		location: "Testplaats, Nederland",
		coordinates: { lat: 51.2, lng: 5.8 },
		clue: "A test clue",
		historicalDescription: "A test description",
		mediaKey: "media/churches/draft-import-one/thumbnail.webp",
		enabled: false,
		management: {
			status: "draft",
			place: "Testplaats",
			country: "Nederland",
			address: "",
			difficulty: null,
			tags: [],
			photos: [],
			primaryPhotoId: null,
			version: 1,
		},
	};
}

function importServices(draft, calls, overrides = {}) {
	return {
		getReplay: async () => undefined,
		getChurch: async () => draft,
		fetchEvidence: async () => allowedLicense,
		fetchImage: async () => ({
			bytes: Buffer.from(calls.image),
			contentType: "image/png",
		}),
		processImage: processChurchPhoto,
		saveCleanup: async (record) => { calls.order.push(["cleanup", record]); },
		storePhoto: async (_event, photoId) => {
			calls.order.push(["store", photoId]);
			return {
				originalKey: `media/churches/${photoId}/original.webp`,
				thumbnailKey: `media/churches/${photoId}/thumbnail.webp`,
			};
		},
		transact: async (...args) => { calls.order.push(["transaction", ...args]); },
		...overrides,
	};
}

test("Commons import writes durable cleanup intent before media and atomically consumes it on commit", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: await sharp({
		create: { width: 20, height: 20, channels: 3, background: "#123456" },
	}).png().toBuffer() };
	const result = await createResearchPhotoImport(
		draft.id,
		{ ...importBody },
		{ id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }),
		{},
		importServices(draft, calls),
	);
	globalThis.researchMediaImportTest = {
		getChurch: async () => draft,
		saveCleanup: async (record) => { calls.order.push(["cleanup", record]); },
		storePhoto: async (_event, photoId) => {
			calls.order.push(["store", photoId]);
			return {
				originalKey: `media/churches/${photoId}/original.webp`,
				thumbnailKey: `media/churches/${photoId}/thumbnail.webp`,
			};
		},
		transact: async (...args) => { calls.order.push(["transaction", ...args]); },
	};
	assert.deepEqual(calls.order.map(([step]) => step), ["cleanup", "store", "transaction"]);
	const cleanup = calls.order[0][1];
	assert.deepEqual(cleanup.keys, [calls.order[1][1] && `media/churches/${calls.order[1][1]}/original.webp`,
		`media/churches/${calls.order[1][1]}/thumbnail.webp`]);
	const committedChurch = calls.order[2][1];
	assert.equal(committedChurch.management.photos[0].reviewStatus, "pending");
	assert.equal(committedChurch.management.photos[0].licenseUrl, importBody.licenseUrl);
	assert.equal(committedChurch.management.primaryPhotoId, committedChurch.management.photos[0].id);
	assert.equal(calls.order[2][7], cleanup.id);
	assert.equal(result.auditRecorded, true);
});

test("Commons import idempotent replay avoids a second external fetch or media write", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: Buffer.alloc(0) };
	let fetchCount = 0;
	const replay = { church: { id: draft.id }, photo: { id: "prior-photo" } };
	const result = await createResearchPhotoImport(
		draft.id,
		{ ...importBody },
		{ id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }),
		{},
		importServices(draft, calls, {
			getReplay: async () => replay,
			fetchEvidence: async () => { fetchCount += 1; return allowedLicense; },
		}),
	);
	assert.equal(result.result, replay);
	assert.equal(result.auditRecorded, false);
	assert.equal(fetchCount, 0);
	assert.deepEqual(calls.order, []);
});

test("Commons import retries recognize validated pre-canonicalization fingerprints", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: Buffer.alloc(0) };
	const body = {
		...importBody,
		sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Church,_Square.jpg",
		imageUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Church%2C_Square.jpg",
	};
	const previous = JSON.stringify({ action: "import-commons-photo", id: draft.id, ...body, title: "File:Church,_Square.jpg" });
	const replay = { church: { id: draft.id }, photo: { id: "prior-photo" } };
	const services = importServices(draft, calls, {
		getReplay: async (_principal, _key, hash, _event, _now, legacyHash) => {
			const legacy = JSON.parse(legacyHash);
			const expected = JSON.parse(previous);
			assert.deepEqual(legacy, expected);
			assert.notEqual(hash, legacyHash);
			return replay;
		},
		getChurch: async () => { throw new Error("Replay must not fetch the draft"); },
	});
	const result = await createResearchPhotoImport(
		draft.id, body, { id: "research-token", scopes: ["media:import"] }, () => ({}), {}, services,
	);
	assert.equal(result.result, replay);
	assert.deepEqual(calls.order, []);
	await assert.rejects(createResearchPhotoImport(
		draft.id, { ...body, imageUrl: `${body.imageUrl}?utm_source=a?&width=300` },
		{ id: "research-token", scopes: ["media:import"] }, () => ({}), {}, services,
	), { statusCode: 400 });
});

test("Commons import uses canonical identities for replay, fetch, storage and legacy duplicates", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: await sharp({
		create: { width: 20, height: 20, channels: 3, background: "#123456" },
	}).png().toBuffer() };
	const principal = { id: "research-token", scopes: ["media:import"] };
	const audit = () => ({ id: "audit", recordType: "audit" });
	const tracked = {
		...importBody,
		imageUrl: `${importBody.imageUrl}?utm_source=example&utm_medium=web`,
		licenseUrl: importBody.licenseUrl.slice(0, -1),
	};
	const hashes = [];
	let fetched;
	let evidenceInput;
	const services = importServices(draft, calls, {
		getReplay: async (_principal, _key, hash) => { hashes.push(hash); return undefined; },
		fetchEvidence: async (input) => { evidenceInput = input; return allowedLicense; },
		fetchImage: async (url) => {
			fetched = url.href;
			return { bytes: calls.image, contentType: "image/png" };
		},
	});
	const result = await createResearchPhotoImport(draft.id, tracked, principal, audit, {}, services);
	assert.equal(fetched, importBody.imageUrl);
	assert.equal(evidenceInput.imageUrl, importBody.imageUrl);
	assert.equal(result.result.photo.imageUrl, importBody.imageUrl);
	assert.equal(result.result.photo.source, importBody.sourcePageUrl);
	assert.equal(result.result.photo.licenseUrl, importBody.licenseUrl);
	await createResearchPhotoImport(draft.id, importBody, principal, audit, {}, {
		...services,
		getReplay: async (_principal, _key, hash) => { hashes.push(hash); return result.result; },
	});
	assert.equal(hashes[0], hashes[1]);

	const duplicateDraft = makeDraft();
	duplicateDraft.management.photos.push({
		imageUrl: tracked.imageUrl, source: "https://example.test/other", creator: "Other",
	});
	await assert.rejects(createResearchPhotoImport(
		draft.id, importBody, principal, audit, {}, importServices(duplicateDraft, calls),
	), (error) => error.statusCode === 409);

	duplicateDraft.management.photos = [{
		imageUrl: "https://example.test/other.jpg",
		source: "https://commons.wikimedia.org/wiki/File:%43hurch.jpg",
		creator: importBody.author,
	}];
	await assert.rejects(createResearchPhotoImport(
		draft.id, importBody, principal, audit, {}, importServices(duplicateDraft, calls),
	), (error) => error.statusCode === 409);
});

test("Commons import fails closed for non-draft targets and duplicate photos", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: Buffer.alloc(0) };
	await assert.rejects(createResearchPhotoImport(
		draft.id,
		{ ...importBody },
		{ id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }),
		{},
		importServices(draft, calls, { getChurch: async () => undefined }),
	), (error) => error.statusCode === 404);
	assert.deepEqual(calls.order, []);

	const duplicateDraft = structuredClone(draft);
	duplicateDraft.management.photos.push({
		id: "prior-photo",
		originalKey: "media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/original.webp",
		thumbnailKey: "media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/thumbnail.webp",
		source: importBody.sourcePageUrl,
		imageUrl: importBody.imageUrl,
		creator: importBody.author,
		license: importBody.licenseId,
		attribution: importBody.credit,
		description: importBody.description,
	});
	await assert.rejects(createResearchPhotoImport(
		draft.id,
		{ ...importBody },
		{ id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }),
		{},
		importServices(duplicateDraft, calls),
	), (error) => error.statusCode === 409);
	assert.deepEqual(calls.order, []);
});

test("Commons import preserves an existing primary photo and returns the new version and credit", async () => {
	const draft = makeDraft();
	draft.management.primaryPhotoId = "existing-photo";
	draft.management.photos.push({ id: "existing-photo", imageUrl: "https://example.test/other.jpg" });
	const calls = { order: [], image: await sharp({
		create: { width: 20, height: 20, channels: 3, background: "#123456" },
	}).png().toBuffer() };
	const result = await createResearchPhotoImport(
		draft.id, { ...importBody }, { id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }), {}, importServices(draft, calls),
	);
	const church = calls.order[2][1];
	assert.equal(church.management.primaryPhotoId, "existing-photo");
	assert.equal(church.mediaKey, draft.mediaKey);
	assert.equal(church.management.photos.length, 2);
	assert.equal(result.result.church.version, 2);
	assert.equal(result.result.photo.attribution, importBody.credit);
});

test("Commons import rejects stale drafts and publication during image retrieval", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: await sharp({
		create: { width: 20, height: 20, channels: 3, background: "#123456" },
	}).png().toBuffer() };
	const principal = { id: "research-token", scopes: ["media:import"] };
	const audit = () => ({ id: "audit", recordType: "audit" });
	await assert.rejects(createResearchPhotoImport(
		draft.id, { ...importBody, version: 2 }, principal, audit, {}, importServices(draft, calls),
	), (error) => error.statusCode === 409);
	let reads = 0;
	await assert.rejects(createResearchPhotoImport(
		draft.id, { ...importBody }, principal, audit, {}, importServices(draft, calls, {
			getChurch: async () => {
				reads += 1;
				return reads === 1 ? draft : { ...draft, management: { ...draft.management, status: "available" } };
			},
		}),
	), (error) => error.statusCode === 404);
	assert.deepEqual(calls.order, []);
});

test("Commons import leaves durable cleanup intent if media storage fails", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: await sharp({
		create: { width: 20, height: 20, channels: 3, background: "#123456" },
	}).png().toBuffer() };
	await assert.rejects(createResearchPhotoImport(
		draft.id, { ...importBody }, { id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }), {}, importServices(draft, calls, {
			storePhoto: async () => { throw new Error("storage unavailable"); },
		}),
	), /storage unavailable/);
	assert.deepEqual(calls.order.map(([step]) => step), ["cleanup"]);
	assert.equal(calls.order[0][1].status, "pending");
});

test("Commons import leaves cleanup pending when the versioned transaction loses a race", async () => {
	const draft = makeDraft();
	const calls = { order: [], image: await sharp({
		create: { width: 20, height: 20, channels: 3, background: "#123456" },
	}).png().toBuffer() };
	await assert.rejects(createResearchPhotoImport(
		draft.id, { ...importBody }, { id: "research-token", scopes: ["media:import"] },
		() => ({ id: "audit", recordType: "audit" }), {}, importServices(draft, calls, {
			transact: async () => { throw new Error("version conflict"); },
		}),
	), /version conflict/);
	assert.deepEqual(calls.order.map(([step]) => step), ["cleanup", "store"]);
	assert.equal(calls.order[0][1].status, "pending");
});
