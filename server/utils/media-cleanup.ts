export type MediaCleanupRecord = {
	id: string;
	churchId: string;
	keys: [string, string];
	status: "pending" | "processing" | "blocked";
	attempts: number;
	nextAttemptAt: number;
	leaseUntil?: number;
};

export type MediaCleanupDependencies = {
	listDue(now: number, limit: number): Promise<MediaCleanupRecord[]>;
	claim(record: MediaCleanupRecord, now: number): Promise<MediaCleanupRecord | undefined>;
	isReferenced(keys: string[]): Promise<boolean>;
	removeObject(key: string): Promise<void>;
	complete(record: MediaCleanupRecord): Promise<void>;
	defer(record: MediaCleanupRecord, nextAttemptAt: number): Promise<void>;
	block(record: MediaCleanupRecord): Promise<void>;
};

export const MEDIA_CLEANUP_BATCH_LIMIT = 20;
export const MEDIA_CLEANUP_INITIAL_DELAY_MS = 5 * 60_000;

const KEY_PATTERN = /^media\/churches\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(?:original|thumbnail)\.webp$/;

export async function processMediaCleanupBatch(
	dependencies: MediaCleanupDependencies,
	now = Date.now(),
): Promise<{ completed: number; deferred: number; blocked: number }> {
	const records = await dependencies.listDue(now, MEDIA_CLEANUP_BATCH_LIMIT);
	const result = { completed: 0, deferred: 0, blocked: 0 };

	for (const record of records.slice(0, MEDIA_CLEANUP_BATCH_LIMIT)) {
		if (!Array.isArray(record.keys) || record.keys.length !== 2 ||
			!record.keys.every((key) => typeof key === "string" && KEY_PATTERN.test(key))) {
			console.error(JSON.stringify({ event: "media_cleanup_deferred", cleanupId: record.id, reason: "invalid_record" }));
			result.deferred += 1;
			continue;
		}
		const claimed = await dependencies.claim(record, now);
		if (!claimed) continue;

		try {
			if (await dependencies.isReferenced(claimed.keys)) {
				await dependencies.block(claimed);
				console.error(JSON.stringify({ event: "media_cleanup_blocked", cleanupId: claimed.id, reason: "referenced_media" }));
				result.blocked += 1;
				continue;
			}
			await Promise.all(claimed.keys.map((key) => dependencies.removeObject(key)));
			await dependencies.complete(claimed);
			console.info(JSON.stringify({ event: "media_cleanup_completed", cleanupId: claimed.id }));
			result.completed += 1;
		} catch {
			const retry = Math.min(60 * 60_000, 60_000 * 2 ** Math.min(claimed.attempts, 6));
			await dependencies.defer(claimed, now + retry);
			console.error(JSON.stringify({ event: "media_cleanup_deferred", cleanupId: claimed.id, reason: "cleanup_failed" }));
			result.deferred += 1;
		}
	}

	return result;
}
