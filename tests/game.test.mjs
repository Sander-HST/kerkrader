import assert from "node:assert/strict";
import test from "node:test";

import { getAmsterdamDate, millisecondsUntilNextAmsterdamDay } from "../app/game/dailyDate.ts";
import { distanceInKm, MAX_ROUND_SCORE, scoreForDistance } from "../app/game/geometry.ts";
import { mockGameProvider } from "../app/game/mockProvider.ts";
import {
	CHURCH_PLACEHOLDER_IMAGE,
	resolveMediaUrl,
} from "../app/game/media.ts";
import { restoreGameSession } from "../app/game/session.ts";

class MemoryStorage {
	values = new Map();

	getItem(key) {
		return this.values.get(key) ?? null;
	}

	setItem(key, value) {
		this.values.set(key, value);
	}

	removeItem(key) {
		this.values.delete(key);
	}
}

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

test("same-day challenge is shared and its round order changes deterministically by date", () => {
	const first = mockGameProvider.getDailyChallenge("2026-12-24");
	const sameDay = mockGameProvider.getDailyChallenge("2026-12-24");
	const nextDay = mockGameProvider.getDailyChallenge("2026-12-25");

	assert.deepEqual(first, sameDay);
	assert.equal(first.churchIds.length, 5);
	assert.equal(new Set(first.churchIds).size, 5);
	assert.notDeepEqual(first.churchIds, nextDay.churchIds);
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

test("game preserves a draft marker, rejects duplicate guesses, and completes five rounds", () => {
	const challenge = mockGameProvider.getDailyChallenge("2026-12-24");
	const storage = new MemoryStorage();
	let session = mockGameProvider.startOrResumeGame(challenge);
	const prompt = mockGameProvider.getCurrentChurch(session);

	assert.ok(prompt);
	assert.equal("coordinates" in prompt, false);
	assert.equal("churchName" in prompt, false);
	assert.equal("location" in prompt, false);

	session = { ...session, draftGuess: { lat: 52.1, lng: 5.1 } };
	storage.setItem("game", JSON.stringify(session));
	const restored = restoreGameSession(storage, "game", challenge.date, challenge);
	assert.equal(restored.reason, "restored");
	assert.deepEqual(restored.session?.draftGuess, { lat: 52.1, lng: 5.1 });
	session = restored.session;

	for (let round = 0; round < challenge.churchIds.length; round++) {
		const guess =
			session.draftGuess ?? { lat: 51 + round * 0.1, lng: 5 + round * 0.1 };
		session = mockGameProvider.submitGuess(session, guess);
		assert.equal(session.state, "revealing");
		assert.ok(mockGameProvider.getRevealResult(session));
		assert.throws(
			() => mockGameProvider.submitGuess(session, guess),
			/A guess can only be submitted once/,
		);
		session = mockGameProvider.advanceToNextRound(session);
		if (round < challenge.churchIds.length - 1) {
			assert.equal(session.state, "guessing");
			session = {
				...session,
				draftGuess: { lat: 51 + (round + 1) * 0.1, lng: 5 + (round + 1) * 0.1 },
			};
		}
	}

	assert.equal(session.state, "completed");
	const result = mockGameProvider.getGameResult(session);
	assert.equal(result?.rounds.length, 5);
	assert.equal(result?.maxScore, 5000);
	assert.equal(
		result?.totalScore,
		result?.rounds.reduce((sum, item) => sum + item.score, 0),
	);
	assert.ok(result?.rounds.every((round) => round.score >= 0 && round.score <= 1000));
});

test("invalid and stale stored sessions are discarded without restoring old progress", () => {
	const storage = new MemoryStorage();
	const challenge = mockGameProvider.getDailyChallenge("2026-12-25");

	storage.setItem("game", "{not valid");
	assert.equal(
		restoreGameSession(storage, "game", challenge.date, challenge).reason,
		"invalid",
	);
	assert.equal(storage.getItem("game"), null);

	storage.setItem("game", JSON.stringify({ challengeDate: "2026-12-24" }));
	assert.equal(
		restoreGameSession(storage, "game", challenge.date, challenge).reason,
		"stale",
	);
	assert.equal(storage.getItem("game"), null);
});
