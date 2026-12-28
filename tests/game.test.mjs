import assert from "node:assert/strict";
import test from "node:test";

import { getAmsterdamDate, millisecondsUntilNextAmsterdamDay } from "../app/game/dailyDate.ts";
import { distanceInKm, MAX_ROUND_SCORE, scoreForDistance } from "../app/game/geometry.ts";
import { formatRevealDistance, revealFeedback, revealPoints } from "../app/game/revealPresentation.ts";
import { isDevGameResetEnabled } from "../server/utils/dev-game-reset.ts";
import {
	isValidChallengeDate,
	parseChallengeRounds,
	requireChallengeDate,
	requireChallengeMonth,
	validateChallengeRoundReferences,
} from "../server/utils/challenge-validation.ts";
import {
	CHURCH_PLACEHOLDER_IMAGE,
	resolveMediaUrl,
} from "../app/game/media.ts";
import { projectPublicChurchSnapshot } from "../app/game/models.ts";
import { completedRounds, createShareText, resultStatistics } from "../app/game/resultPresentation.ts";

test("completed results pair saved guesses and rank authoritative scores and distances", () => {
	const rounds = [10, 4, 4, 0, 100].map((distanceKm, index) => ({
		churchId: `private-${index}`,
		churchName: `Secret church ${index}`,
		location: "Secret place",
		correctCoordinates: { lat: 51, lng: 4 },
		distanceKm,
		score: index === 3 ? 700 : 900,
		historicalDescription: "Secret history",
	}));
	const result = { challengeDate: "2026-03-29", totalScore: 4321, maxScore: 5000, rounds };
	const session = {
		state: "completed",
		challengeDate: result.challengeDate,
		rounds: rounds.map((round, index) => ({
			churchId: round.churchId,
			guess: { coordinates: { lat: 52 + index, lng: 5 }, submittedAt: "private-token" },
		})),
	};
	assert.deepEqual(resultStatistics(rounds), { meanDistance: 23.6, bestIndex: 1 });
	assert.equal(resultStatistics([]), null);
	assert.equal(completedRounds(result, session).length, 5);
	assert.deepEqual(completedRounds(result, session)[2].guess, { lat: 54, lng: 5 });
	assert.deepEqual(completedRounds(result, { ...session, state: "guessing" }), []);
	assert.deepEqual(completedRounds(result, { ...session, challengeDate: "2026-03-30" }), []);
	assert.deepEqual(completedRounds(result, { ...session, rounds: session.rounds.slice(1) }), []);
	assert.deepEqual(completedRounds(result, { ...session, rounds: session.rounds.map((round, index) => index ? round : { ...round, guess: null }) }), []);
	const text = createShareText(result);
	assert.match(text, /2026-03-29/);
	assert.match(text, /4\.321 \/ 5\.000/);
	assert.equal((text.match(/🟩|🟨|🟧/gu) || []).length, 5);
	assert.match(text, /https:\/\/kerkrader\.nl$/);
	for (const secret of ["private-", "Secret", "51", "private-token"]) assert.equal(text.includes(secret), false);
});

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
	assert.equal(millisecondsUntilNextAmsterdamDay(new Date("2026-03-28T23:00:00.000Z")), 23 * 60 * 60 * 1000);
	assert.equal(millisecondsUntilNextAmsterdamDay(new Date("2026-10-24T22:00:00.000Z")), 25 * 60 * 60 * 1000);
	assert.equal(getAmsterdamDate(new Date("2026-03-28T23:30:00.000Z")), "2026-03-29");
	assert.equal(getAmsterdamDate(new Date("2026-10-25T23:30:00.000Z")), "2026-10-26");
});

test("challenge dates are strict calendar dates and use an injected Amsterdam day", () => {
	assert.equal(isValidChallengeDate("2026-03-29"), true);
	assert.equal(isValidChallengeDate("2026-02-29"), false);
	assert.equal(isValidChallengeDate("2026-3-09"), false);
	assert.equal(requireChallengeDate("2026-03-29", "2026-03-29"), "2026-03-29");
	assert.equal(requireChallengeDate("2026-03-30", "2026-03-29"), "2026-03-30");
	assert.throws(() => requireChallengeDate("2026-03-28", "2026-03-29"));
	assert.equal(requireChallengeMonth("2026-12"), "2026-12");
	assert.throws(() => requireChallengeMonth("2026-13"));
});

test("public game snapshots exclude admin research metadata and catalog-only fields", () => {
	const snapshot = projectPublicChurchSnapshot({
		id: "public-safe-id",
		name: "Private catalog name",
		location: "Private catalog location",
		coordinates: { lat: 50.8, lng: 6.0 },
		clue: "Public clue",
		historicalDescription: "Reveal description",
		mediaKey: "media/churches/example/thumbnail.webp",
		research: {
			verificationStatus: "verified",
			osm: null,
			wikidataQid: { value: "Q123", verificationStatus: "verified" },
			rijksmonumentId: null,
			sources: [],
			retrievedAt: "2026-12-28T06:33:45Z",
			verifiedAt: null,
		},
	});
	assert.deepEqual(Object.keys(snapshot).sort(), [
		"clue",
		"historicalDescription",
		"id",
		"location",
		"coordinates",
		"mediaKey",
		"name",
	].sort());
	assert.equal("research" in snapshot, false);
	assert.equal("management" in snapshot, false);
});

test("challenge drafts require exactly five safe references and publication requires five unique churches", () => {
	const rounds = parseChallengeRounds(Array.from({ length: 5 }, (_, index) => ({
		churchId: `church-${index}`,
		photoId: null,
	})));
	assert.equal(rounds.length, 5);
	assert.doesNotThrow(() => validateChallengeRoundReferences(rounds));
	assert.throws(() => parseChallengeRounds(rounds.slice(0, 4)));
	assert.throws(() => parseChallengeRounds([
		{ churchId: "church-1", photoId: null, mediaKey: "untrusted" },
		...rounds.slice(1),
	]));
	assert.throws(() => validateChallengeRoundReferences(rounds.map((round, index) => ({
		...round,
		churchId: index === 4 ? "church-0" : round.churchId,
	}))));
	assert.throws(() => validateChallengeRoundReferences(rounds.map((round, index) => ({
		...round,
		churchId: index === 4 ? null : round.churchId,
	}))));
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
