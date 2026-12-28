import assert from "node:assert/strict";
import test from "node:test";
import { processMediaCleanupBatch } from "../server/utils/media-cleanup.ts";

const cleanup = {
	id: "cleanup:one",
	churchId: "draft-one",
	keys: [
		"media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/original.webp",
		"media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/thumbnail.webp",
	],
	status: "pending",
	attempts: 0,
	nextAttemptAt: 0,
};

function dependencies(overrides = {}) {
	const calls = { removed: [], completed: [], deferred: [], blocked: [], claims: 0 };
	return {
		calls,
		listDue: async () => [structuredClone(cleanup)],
		claim: async (record) => ({ ...record, status: "processing", attempts: 1, leaseUntil: 1000 }),
		isReferenced: async () => false,
		removeObject: async (key) => { calls.removed.push(key); },
		complete: async (record) => { calls.completed.push(record.id); },
		defer: async (record, nextAttemptAt) => { calls.deferred.push({ id: record.id, nextAttemptAt }); },
		block: async (record) => { calls.blocked.push(record.id); },
		...overrides,
	};
}

test("durable cleanup retries a partial object deletion idempotently", async () => {
	let failOnce = true;
	const deps = dependencies({
		removeObject: async (key) => {
			if (key.endsWith("thumbnail.webp") && failOnce) {
				failOnce = false;
				throw new Error("storage unavailable");
			}
			deps.calls.removed.push(key);
		},
	});

	const first = await processMediaCleanupBatch(deps, 10_000);
	assert.deepEqual(first, { completed: 0, deferred: 1, blocked: 0 });
	assert.equal(deps.calls.deferred.length, 1);
	assert.equal(deps.calls.completed.length, 0);

	const second = await processMediaCleanupBatch(deps, 20_000);
	assert.deepEqual(second, { completed: 1, deferred: 0, blocked: 0 });
	assert.equal(deps.calls.removed.length, 3);
	assert.deepEqual(deps.calls.completed, ["cleanup:one"]);
});

test("repeated cleanup delivery cannot delete media twice after a successful claim", async () => {
	const deps = dependencies({
		listDue: async () => [structuredClone(cleanup), structuredClone(cleanup)],
		claim: async () => {
			deps.calls.claims += 1;
			return deps.calls.claims === 1
				? { ...cleanup, status: "processing", attempts: 1, leaseUntil: 1000 }
				: undefined;
		},
	});
	const result = await processMediaCleanupBatch(deps, 10_000);
	assert.deepEqual(result, { completed: 1, deferred: 0, blocked: 0 });
	assert.equal(deps.calls.removed.length, 2);
});

test("referenced church media is retained and escalated instead of deleted", async () => {
	const deps = dependencies({ isReferenced: async () => true });
	const result = await processMediaCleanupBatch(deps, 10_000);
	assert.deepEqual(result, { completed: 0, deferred: 0, blocked: 1 });
	assert.equal(deps.calls.removed.length, 0);
	assert.deepEqual(deps.calls.blocked, ["cleanup:one"]);
});

test("malformed cleanup keys fail closed without attempting deletion", async () => {
	const deps = dependencies({
		listDue: async () => [{ ...cleanup, keys: ["../../unrelated", cleanup.keys[1]] }],
	});
	const result = await processMediaCleanupBatch(deps, 10_000);
	assert.deepEqual(result, { completed: 0, deferred: 1, blocked: 0 });
	assert.equal(deps.calls.removed.length, 0);
});
