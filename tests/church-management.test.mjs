import assert from "node:assert/strict";
import test from "node:test";
import {
	buildManagedChurch,
	hasPrimaryChurchPhoto,
	parseChurchInput,
	toChurchAdminView,
} from "../server/utils/church-management.ts";
import { processChurchPhoto } from "../server/utils/church-photo-processing.ts";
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

test("legacy seed churches keep their IDs and project as available compatibility records", () => {
	const view = toChurchAdminView(legacyChurch);
	assert.equal(view.id, legacyChurch.id);
	assert.equal(view.status, "available");
	assert.equal(view.legacy, true);
	assert.equal(view.mediaKey, legacyChurch.mediaKey);
	assert.deepEqual(view.coordinates, legacyChurch.coordinates);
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
