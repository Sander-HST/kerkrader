import assert from "node:assert/strict";
import test from "node:test";

import { getAmsterdamDate, millisecondsUntilNextAmsterdamDay } from "../app/game/dailyDate.ts";
import { distanceInKm, MAX_ROUND_SCORE, scoreForDistance } from "../app/game/geometry.ts";
import { formatRevealDistance, revealFeedback, revealPoints } from "../app/game/revealPresentation.ts";
import { isDevGameResetEnabled } from "../server/utils/dev-game-reset.ts";
import {
	CHURCH_PLACEHOLDER_IMAGE,
	resolveMediaUrl,
} from "../app/game/media.ts";

test("reveal presentation formats authoritative distances and wraps map points", () => {
	assert.equal(formatRevealDistance(0), "0 meter");
	assert.equal(formatRevealDistance(0.999), "999 meter");
	assert.equal(formatRevealDistance(12345.6), "12.345,6 km");
	assert.equal(revealFeedback(0), "Heilige precisie!");
	assert.equal(revealFeedback(1), "Wat een scherpe blik!");
	assert.equal(revealFeedback(25), "Je zat in de buurt!");
	assert.equal(revealFeedback(100), "Een mooie ontdekkingsreis!");
	assert.deepEqual(revealPoints({ lat: 0, lng: -179 }, { lat: 1, lng: 179 }), [[0, 181], [1, 179]]);
	assert.deepEqual(revealPoints({ lat: 52, lng: 5 }, { lat: 52, lng: 5 }), [[52, 5], [52, 5]]);
});

test("development reset requires the flag, development mode, and a local database", () => {
	assert.equal(isDevGameResetEnabled(true, true, true, "http://localhost:8000"), true);
	assert.equal(isDevGameResetEnabled(true, false, true, "http://localhost:8000"), false);
	assert.equal(isDevGameResetEnabled(false, true, true, "http://localhost:8000"), false);
	assert.equal(isDevGameResetEnabled(true, true, false, "http://localhost:8000"), false);
	assert.equal(isDevGameResetEnabled(true, true, true, "https://example.test"), false);
	assert.equal(isDevGameResetEnabled(true, true, true, "http://localhost.example.test"), false);
	assert.equal(isDevGameResetEnabled(true, true, true, "http://[::1]:8000"), true);
});

test("Haversine distance returns zero for the same place and is symmetric", () => {
	const kerkrade = { lat: 50.8688, lng: 6.0648 };
	const utrecht = { lat: 52.0907, lng: 5.1214 };

	assert.equal(distanceInKm(kerkrade, kerkrade), 0);
	assert.ok(distanceInKm(kerkrade, utrecht) > 150);
	assert.ok(
		Math.abs(distanceInKm(kerkrade, utrecht) - distanceInKm(utrecht, kerkrade)) <
			0.000001,
	);
});
test("distance scoring honors the maximum, zero floor, and monotonic decrease", () => {
	assert.equal(scoreForDistance(0), MAX_ROUND_SCORE);
	assert.ok(scoreForDistance(1) < scoreForDistance(0));
	assert.ok(scoreForDistance(100) < scoreForDistance(1));
	assert.ok(scoreForDistance(500) < scoreForDistance(100));
	assert.equal(scoreForDistance(100_000), 0);
	assert.throws(() => scoreForDistance(-1), RangeError);
	assert.throws(() => scoreForDistance(Number.NaN), RangeError);
});

test("Amsterdam date and countdown roll over at local midnight, including DST", () => {
	const beforeMidnight = new Date("2026-12-24T22:59:00.000Z");
	const afterMidnight = new Date("2026-12-24T23:00:00.000Z");
	assert.equal(getAmsterdamDate(beforeMidnight), "2026-12-24");
	assert.equal(getAmsterdamDate(afterMidnight), "2026-12-25");
	assert.equal(
		millisecondsUntilNextAmsterdamDay(new Date("2026-12-24T22:30:00.000Z")),
		30 * 60 * 1000,
	);

	const dstAfternoon = new Date("2026-03-29T10:00:00.000Z");
	assert.equal(getAmsterdamDate(dstAfternoon), "2026-03-29");
	assert.equal(millisecondsUntilNextAmsterdamDay(dstAfternoon), 12 * 60 * 60 * 1000);
});

test("media URLs use relative opaque keys for local and same-origin delivery", () => {
	const key =
		"media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/thumbnail.webp";

	assert.equal(
		resolveMediaUrl("http://localhost:9000/church-media", key),
		`http://localhost:9000/church-media/${key}`,
	);
	assert.equal(resolveMediaUrl("/", key), `/${key}`);
	assert.equal(
		resolveMediaUrl("https://media.example.test", "https://example.test/photo.webp"),
		CHURCH_PLACEHOLDER_IMAGE,
	);
	assert.equal(
		resolveMediaUrl("https://media.example.test", "media/churches/rolduc/original.webp"),
		CHURCH_PLACEHOLDER_IMAGE,
	);
});
