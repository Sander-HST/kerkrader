import assert from "node:assert/strict";
import test from "node:test";
import {
	buildManagedChurch,
	hasPrimaryChurchPhoto,
	parseChurchInput,
	toChurchAdminView,
} from "../server/utils/church-management.ts";
import { processChurchPhoto } from "../server/utils/church-photo-processing.ts";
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
