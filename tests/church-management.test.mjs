import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import {
	buildManagedChurch,
	findChurchDuplicateFlags,
	hasPrimaryChurchPhoto,
	parseChurchInput,
	toChurchAdminDetailView,
	toChurchAdminView,
} from "../server/utils/church-management.ts";
import { processChurchPhoto } from "../server/utils/church-photo-processing.ts";
import {
	removeResearchSource,
	renameResearchSource,
	sourceReferenceCount,
	updateResearchIdentifier,
} from "../app/utils/church-research-editor.ts";
import { buildAdminDashboard, dashboardToday, offsetDashboardDate } from "../server/utils/admin-dashboard.ts";
import sharp from "sharp";

const legacyChurch = {
	id: "seed-church",
	name: "Seed Church",
	location: "Kerkrade, Limburg",
	coordinates: { lat: 50.8, lng: 6.0 },
	clue: "Seed clue",
	historicalDescription: "Seed history",
	mediaKey: "media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/thumbnail.webp",
	enabled: true,
};

const draft = {
	name: "New Church",
	place: "Utrecht",
	country: "Nederland",
	address: "",
	coordinates: { lat: 52.09, lng: 5.12 },
	clue: "A clue",
	historicalDescription: "A description",
	difficulty: null,
	tags: ["gotisch", "protestants"],
	status: "draft",
};

function researchedChurch() {
	const entry = { sourceId: "source-1", retrievedAt: "2026-12-28T06:33:45.000Z", verifiedAt: "2026-12-28T06:33:45.000Z", note: null };
	return {
		verificationStatus: "verified",
		osm: { value: { elementType: "way", elementId: "123" }, verificationStatus: "verified", provenance: [{ ...entry }] },
		wikidataQid: { value: "Q123", verificationStatus: "verified", provenance: [{ ...entry }] },
		rijksmonumentId: { value: "123", verificationStatus: "verified", provenance: [{ ...entry }] },
		sources: [{ id: "source-1", kind: "other", url: "https://example.test/", title: null, attribution: null, license: null, retrievedAt: entry.retrievedAt }],
		retrievedAt: entry.retrievedAt,
		verifiedAt: entry.verifiedAt,
		fieldProvenance: { name: [{ ...entry }], osm: [{ ...entry }], wikidata: [{ ...entry }], rijksmonument: [{ ...entry }] },
	};
}

test("identifier edits preserve provenance and invalidate verification only when values change", () => {
	for (const [key, unchanged, changed, field] of [
		["osm", { elementType: "way", elementId: "123" }, { elementType: "relation", elementId: "123" }, "osm"],
		["osm", { elementType: "way", elementId: "123" }, { elementType: "way", elementId: "456" }, "osm"],
		["wikidataQid", "Q123", "Q456", "wikidata"],
		["rijksmonumentId", "123", "456", "rijksmonument"],
	]) {
		const research = researchedChurch();
		const original = structuredClone(research);
		updateResearchIdentifier(research, key, unchanged);
		assert.deepEqual(research, original);
		updateResearchIdentifier(research, key, changed);
		assert.equal(research[key].verificationStatus, "unverified");
		assert.equal(research[key].provenance[0].sourceId, "source-1");
		assert.equal(research[key].provenance[0].verifiedAt, null);
		assert.equal(research.fieldProvenance[field][0].verifiedAt, null);
		assert.equal(research.fieldProvenance.name[0].verifiedAt, original.verifiedAt);
		assert.equal(research.verificationStatus, "unverified");
		assert.equal(research.verifiedAt, null);
		assert.doesNotThrow(() => parseChurchInput({ ...draft, research }));
	}
});

test("source renaming updates all provenance references, and removal leaves a valid savable form", () => {
	const research = researchedChurch();
	research.sources.push({ ...research.sources[0], id: "other" });
	assert.equal(sourceReferenceCount(research, "source-1"), 7);
	assert.equal(renameResearchSource(research, 0, "other"), false);
	assert.equal(renameResearchSource(research, 0, "  "), false);
	assert.equal(sourceReferenceCount(research, "source-1"), 7);
	assert.equal(renameResearchSource(research, 0, " renamed "), true);
	assert.equal(sourceReferenceCount(research, "source-1"), 0);
	assert.equal(sourceReferenceCount(research, "renamed"), 7);
	assert.doesNotThrow(() => parseChurchInput({ ...draft, research }));
	removeResearchSource(research, 0);
	assert.equal(sourceReferenceCount(research, "renamed"), 0);
	assert.equal(research.osm.verificationStatus, "unverified");
	assert.equal(research.wikidataQid.verificationStatus, "unverified");
	assert.equal(research.rijksmonumentId.verificationStatus, "unverified");
	assert.equal(research.verificationStatus, "unverified");
	assert.equal(research.verifiedAt, null);
	assert.doesNotThrow(() => parseChurchInput({ ...draft, research }));
});

test("legacy seed churches keep their IDs and project as available compatibility records", () => {
	const view = toChurchAdminView(legacyChurch);
	assert.equal(view.id, legacyChurch.id);
	assert.equal(view.status, "available");
	assert.equal(view.legacy, true);
	assert.equal(view.mediaKey, legacyChurch.mediaKey);
	assert.deepEqual(view.coordinates, legacyChurch.coordinates);
	assert.equal(view.research.verificationStatus, "unverified");
	assert.equal(view.research.osm, null);
	assert.equal(view.research.sources.length, 0);
});

test("admin church detail remains available when only its duplicate scan fails", async () => {
	const church = buildManagedChurch(parseChurchInput({ ...draft, research: researchedChurch() }));
	const failedScan = await toChurchAdminDetailView(church, async () => {
		throw new Error("scan unavailable");
	});
	assert.deepEqual(failedScan, toChurchAdminView(church, [], "unavailable"));
	assert.equal(failedScan.research.wikidataQid.value, "Q123");

	const duplicate = { ...church, id: "another-church" };
	const successfulScan = await toChurchAdminDetailView(church, async () => [church, duplicate]);
	assert.equal(successfulScan.duplicateScanStatus, "available");
	assert.ok(successfulScan.duplicateFlags.some((flag) =>
		flag.kind === "exact-wikidata" && flag.churchIds.includes("another-church")));
});

test("admin detail handler returns the church when its duplicate scan fails", async () => {
	const result = await build({
		entryPoints: ["server/api/admin/churches/[id].get.ts"],
		bundle: true,
		platform: "node",
		format: "esm",
		write: false,
		plugins: [{
			name: "church-detail-test-dependencies",
			setup(builder) {
				builder.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/(repositories\/churches|utils\/church-management|utils\/admin-auth)$/ }, (args) => ({
					path: args.path,
					namespace: "church-detail-test",
				}));
				builder.onLoad({ filter: /.*/, namespace: "church-detail-test" }, (args) => ({
					contents: args.path.endsWith("repositories/churches")
						? "export const getChurchById = (...args) => globalThis.churchDetailTest.getChurchById(...args); export const listChurches = (...args) => globalThis.churchDetailTest.listChurches(...args);"
						: args.path.endsWith("utils/admin-auth")
							? "export const requireAdmin = (...args) => globalThis.churchDetailTest.requireAdmin(...args);"
							: "export const toChurchAdminDetailView = (...args) => globalThis.churchDetailTest.toChurchAdminDetailView(...args);",
					loader: "js",
				}));
			},
		}],
	});
	const church = buildManagedChurch(parseChurchInput({ ...draft, research: researchedChurch() }));
	const previous = {
		defineEventHandler: globalThis.defineEventHandler,
		getRouterParam: globalThis.getRouterParam,
		createError: globalThis.createError,
		churchDetailTest: globalThis.churchDetailTest,
	};
	try {
		globalThis.defineEventHandler = (handler) => handler;
		globalThis.getRouterParam = (event) => event.id;
		globalThis.createError = (details) => Object.assign(new Error(details.statusMessage), details);
		globalThis.churchDetailTest = {
			requireAdmin: async () => {},
			getChurchById: async () => church,
			listChurches: async () => { throw new Error("scan failed"); },
			toChurchAdminDetailView,
		};
		const moduleUrl = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`;
		const { default: handler } = await import(moduleUrl);
		const response = await handler({ id: church.id });
		assert.equal(response.id, church.id);
		assert.equal(response.research.wikidataQid.value, "Q123");
		assert.equal(response.duplicateScanStatus, "unavailable");
		assert.deepEqual(response.duplicateFlags, []);
		globalThis.churchDetailTest.getChurchById = async () => undefined;
		await assert.rejects(handler({ id: church.id }), { statusCode: 404 });
		globalThis.churchDetailTest.getChurchById = async () => { throw new Error("read failed"); };
		await assert.rejects(handler({ id: church.id }), /read failed/);
	} finally {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	}
});

test("duplicate detection reports exact normalized IDs, nearby records and name collisions without merging", () => {
	const research = {
		verificationStatus: "verified",
		osm: { value: { elementType: "node", elementId: "123456" }, verificationStatus: "verified" },
		wikidataQid: { value: "Q123", verificationStatus: "verified" },
		rijksmonumentId: { value: "12345", verificationStatus: "verified" },
		sources: [],
		retrievedAt: null,
		verifiedAt: null,
	};
	const church = {
		...legacyChurch,
		id: "church-a",
		name: "Sint Martinus Kerk",
		location: "Kerkrade, Nederland",
		coordinates: { lat: 50.865, lng: 6.062 },
		management: {
			status: "draft",
			place: "Kerkrade",
			country: "Nederland",
			address: "",
			difficulty: null,
			tags: [],
			photos: [],
			primaryPhotoId: null,
			version: 1,
			research,
		},
	};
	const duplicate = {
		...church,
		id: "church-b",
		name: "Sint-Martinus Kerk",
		coordinates: { lat: 50.86505, lng: 6.06205 },
		management: {
			...church.management,
			research: {
				...research,
				osm: { value: { elementType: "node", elementId: "000123456" }, verificationStatus: "verified" },
				wikidataQid: { value: "q00123", verificationStatus: "verified" },
				rijksmonumentId: { value: "012345", verificationStatus: "verified" },
			},
		},
	};
	const flags = findChurchDuplicateFlags(church, [church, duplicate]);
	assert.ok(flags.some((flag) => flag.kind === "exact-osm" && flag.normalizedId === "node/123456"));
	assert.ok(flags.some((flag) => flag.kind === "exact-wikidata"));
	assert.ok(flags.some((flag) => flag.kind === "exact-rijksmonument"));
	assert.ok(flags.some((flag) => flag.kind === "nearby"));
	assert.ok(flags.some((flag) => flag.kind === "name"));
	assert.equal(church.id, "church-a");
	assert.equal(duplicate.id, "church-b");
});

test("research metadata validates normalized identifiers, bounded sources and strict timestamps", () => {
	const valid = parseChurchInput({
		...draft,
		research: {
			verificationStatus: "verified",
			osm: {
				value: { elementType: "node", elementId: "123456" },
				verificationStatus: "verified",
			},
			wikidataQid: {
				value: "Q123",
				verificationStatus: "verified",
			},
			rijksmonumentId: {
				value: "12345",
				verificationStatus: "unverified",
			},
			sources: [{
				id: "osm-1",
				kind: "osm",
				url: "https://www.openstreetmap.org/node/123456",
				title: "OpenStreetMap",
				attribution: "© OpenStreetMap contributors",
				license: "ODbL",
				retrievedAt: "2026-12-28T06:33:45Z",
			}],
			retrievedAt: "2026-12-28T06:33:45Z",
			verifiedAt: "2026-12-28T07:33:45Z",
			fieldProvenance: {
				name: [{
					sourceId: "osm-1",
					retrievedAt: "2026-12-28T06:33:45Z",
					verifiedAt: null,
					note: "Name copied from a labeled map feature",
				}],
				coordinates: [{
					sourceId: "osm-1",
					retrievedAt: "2026-12-28T06:33:45Z",
					verifiedAt: null,
					note: null,
				}],
			},
		},
	});
	assert.equal(valid.research.wikidataQid.value, "Q123");
	assert.equal(valid.research.fieldProvenance.name[0].sourceId, "osm-1");

	for (const invalid of [
		{ ...draft, research: { ...valid.research, osm: { value: { elementType: "node", elementId: "0" }, verificationStatus: "verified" } } },
		{ ...draft, research: { ...valid.research, wikidataQid: { value: "123", verificationStatus: "verified" } } },
		{ ...draft, research: { ...valid.research, retrievedAt: "December 28 2026" } },
		{ ...draft, research: { ...valid.research, sources: Array.from({ length: 21 }, (_, index) => ({ ...valid.research.sources[0], id: `source-${index}` })) } },
	]) {
		assert.throws(() => parseChurchInput(invalid), { statusCode: 400 });
	}
});

test("new churches receive opaque server IDs and are saved as disabled drafts", () => {
	const managed = buildManagedChurch(parseChurchInput(draft));
	assert.match(managed.id, /^[0-9a-f-]{36}$/);
	assert.equal(managed.enabled, false);
	assert.equal(managed.management.status, "draft");
	assert.equal(managed.management.version, 1);
	assert.equal(managed.location, "Utrecht, Nederland");
});

test("catalog validation rejects unsafe fields, coordinates, tags and availability without a credited photo", () => {
	for (const invalid of [
		{ ...draft, coordinates: { lat: 91, lng: 5 } },
		{ ...draft, coordinates: { lat: 52, lng: Number.NaN } },
		{ ...draft, tags: ["stijl", "STIJL"] },
		{ ...draft, name: " " },
		{ ...draft, enabled: true },
		{ ...draft, status: "available" },
	]) {
		assert.throws(() => parseChurchInput(invalid), { statusCode: 400 });
	}
});

test("legacy availability may be edited without changing its existing public image contract", () => {
	const input = parseChurchInput({
		...draft,
		status: "available",
		version: 0,
	}, legacyChurch);
	const managed = buildManagedChurch(input, legacyChurch);
	assert.equal(managed.enabled, true);
	assert.equal(managed.mediaKey, legacyChurch.mediaKey);
	assert.equal(managed.management.legacy, true);
	assert.equal(managed.management.version, 1);
});

test("available status requires a primary photo with complete legal and accessibility metadata", () => {
	const photo = {
		id: "4ecb7e5d-24b1-4efb-a096-22f8d32747c1",
		originalKey: "media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/original.webp",
		thumbnailKey: "media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/thumbnail.webp",
		source: "Photographer",
		creator: "Creator",
		license: "Permission granted",
		attribution: "Photo by Creator",
		description: "The front of the church",
	};
	const existing = {
		...legacyChurch,
		enabled: false,
		management: {
			status: "draft",
			place: "Utrecht",
			country: "Nederland",
			address: "",
			difficulty: null,
			tags: [],
			photos: [photo],
			primaryPhotoId: photo.id,
			version: 1,
		},
	};
	assert.equal(hasPrimaryChurchPhoto(existing.management), true);
	assert.equal(parseChurchInput({
		...draft,
		status: "available",
		version: 1,
	}, existing).status, "available");
	assert.equal(hasPrimaryChurchPhoto({
		...existing.management,
		photos: [{ ...photo, attribution: "" }],
	}), false);
	for (const reviewStatus of ["pending", "rejected"]) {
		const unreviewed = {
			...existing.management,
			photos: [{ ...photo, imageUrl: "https://upload.wikimedia.org/image", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", reviewStatus }],
		};
		assert.equal(hasPrimaryChurchPhoto(unreviewed), false);
		assert.throws(() => parseChurchInput({
			...draft,
			status: "available",
			version: 1,
		}, { ...existing, management: unreviewed }));
	}
	assert.equal(hasPrimaryChurchPhoto({
		...existing.management,
		photos: [{ ...photo, reviewStatus: "approved" }],
	}), true);
});

test("photo processing validates actual format and outputs metadata-free bounded WebP files", async () => {
	const input = await sharp({
		create: { width: 24, height: 16, channels: 3, background: "#897765" },
	})
		.jpeg()
		.withMetadata({ exif: { IFD0: { Artist: "Private camera identifier" } } })
		.toBuffer();
	assert.ok((await sharp(input).metadata()).exif);

	const output = await processChurchPhoto(input, "image/jpeg");
	const original = await sharp(output.original).metadata();
	const thumbnail = await sharp(output.thumbnail).metadata();
	assert.equal(original.format, "webp");
	assert.equal(original.exif, undefined);
	assert.equal(original.width, 24);
	assert.equal(thumbnail.format, "webp");
	assert.equal(thumbnail.exif, undefined);
	assert.ok(output.original.length < 4 * 1024 * 1024);
	assert.ok(output.thumbnail.length < 768 * 1024);
	await assert.rejects(processChurchPhoto(input, "image/png"), { statusCode: 400 });
	await assert.rejects(processChurchPhoto(Buffer.from("not an image"), "image/jpeg"), { statusCode: 400 });
	await assert.rejects(processChurchPhoto(input, "image/svg+xml"), { statusCode: 415 });
});

test("dashboard calendar covers the next 30 civil days and forward streak is not limited to 30", () => {
	const today = "2026-03-28";
	const challenges = Array.from({ length: 42 }, (_, index) => ({
		id: offsetDashboardDate(today, index),
		status: "published",
	}));
	challenges.push({ id: offsetDashboardDate(today, 42), status: "draft" });
	const dashboard = buildAdminDashboard(today, [], challenges, false);
	assert.deepEqual(dashboard.catalog, { total: 0, available: 0, eligible: 0, draft: 0, archived: 0 });
	assert.equal(dashboard.consecutivePublishedDays, 42);
	assert.equal(dashboard.days.length, 30);
	assert.deepEqual(dashboard.days.at(-1), { date: "2026-04-26", status: "published" });
	const gaps = buildAdminDashboard(today, [], [
		{ id: offsetDashboardDate(today, -1), status: "published" },
		{ id: today, status: "published" },
		{ id: "2026-03-30", status: "draft" },
		{ id: "2026-03-31", status: "published" },
	], false);
	assert.equal(gaps.consecutivePublishedDays, 1);
	assert.deepEqual(gaps.days.slice(0, 4), [
		{ date: today, status: "published" },
		{ date: "2026-03-29", status: "missing" },
		{ date: "2026-03-30", status: "draft" },
		{ date: "2026-03-31", status: "published" },
	]);
	assert.equal(buildAdminDashboard(today, [], challenges.slice(1), false).consecutivePublishedDays, 0);
	assert.equal(buildAdminDashboard(today, [], [{ id: today, status: "draft" }], false).consecutivePublishedDays, 0);
});

test("dashboard today follows Amsterdam midnight and civil-date arithmetic crosses DST and years", () => {
	assert.equal(dashboardToday(new Date("2026-03-28T22:59:59Z")), "2026-03-28");
	assert.equal(dashboardToday(new Date("2026-03-28T23:00:00Z")), "2026-03-29");
	assert.equal(dashboardToday(new Date("2026-10-25T22:59:59Z")), "2026-10-25");
	assert.equal(dashboardToday(new Date("2026-10-25T23:00:00Z")), "2026-10-26");
	assert.equal(offsetDashboardDate("2026-12-31", 1), "2027-01-01");
	assert.equal(offsetDashboardDate("2026-03-30", -1), "2026-03-29");
});

test("dashboard catalog eligibility uses publication validation and local legacy fixtures", () => {
	const key = "12345678-1234-1234-1234-123456789abc";
	const photo = {
		id: key,
		originalKey: `media/churches/${key}/original.webp`,
		thumbnailKey: `media/churches/${key}/thumbnail.webp`,
		source: "Source",
		creator: "Creator",
		license: "Permission",
		attribution: "Credit",
		description: "Front view",
	};
	const legacy = { ...legacyChurch, id: "rolduc" };
	const management = {
		status: "available", place: "Kerkrade", country: "Nederland", address: "", difficulty: null,
		tags: [], photos: [photo], primaryPhotoId: photo.id, version: 1,
	};
	const managed = { ...legacy, id: "managed", management };
	const churches = [
		legacy,
		{ ...legacy, id: "not-an-allowed-fixture" },
		managed,
		{ ...managed, id: "alternate", management: { ...management, primaryPhotoId: null } },
		{ ...managed, id: "uncredited", management: { ...management, photos: [{ ...photo, attribution: "" }] } },
		{ ...managed, id: "bad-coordinates", coordinates: { lat: 91, lng: 5 } },
		{ ...managed, id: "disabled", enabled: false },
		{ ...managed, id: "draft", enabled: false, management: { ...management, status: "draft" } },
		{ ...legacy, id: "old-disabled", enabled: false },
	];
	const local = buildAdminDashboard("2026-01-01", churches, [], true);
	assert.deepEqual(local.catalog, { total: 9, available: 7, eligible: 3, draft: 1, archived: 1 });
	assert.equal(buildAdminDashboard("2026-01-01", churches, [], false).catalog.eligible, 2);
});
