import { getAmsterdamDate } from "../../app/game/dailyDate.ts";
import type { AdminDashboard } from "../../app/types/admin-dashboard";
import type { DailyChallengeRecord } from "../repositories/challenges";
import type { Church } from "../repositories/churches";
import { isChurchEligibleForChallenge } from "./challenge-eligibility.ts";
import { toChurchAdminView } from "./church-management.ts";

export function offsetDashboardDate(date: string, days: number): string {
	const value = new Date(`${date}T00:00:00.000Z`);
	value.setUTCDate(value.getUTCDate() + days);
	return value.toISOString().slice(0, 10);
}

export function dashboardToday(now = new Date()): string {
	return getAmsterdamDate(now);
}

export function buildAdminDashboard(
	today: string,
	churches: Church[],
	challenges: Pick<DailyChallengeRecord, "id" | "status">[],
	allowTestPlaceholders: boolean,
): AdminDashboard {
	const catalog: AdminDashboard["catalog"] = {
		total: churches.length,
		available: 0,
		eligible: 0,
		draft: 0,
		archived: 0,
	};
	for (const church of churches) {
		const status = toChurchAdminView(church).status;
		catalog[status] += 1;
		if (isChurchEligibleForChallenge(church, allowTestPlaceholders)) catalog.eligible += 1;
	}
	const statuses = new Map(challenges.map(({ id, status }) => [id, status]));
	let consecutivePublishedDays = 0;
	while (statuses.get(offsetDashboardDate(today, consecutivePublishedDays)) === "published") {
		consecutivePublishedDays += 1;
	}
	const days: AdminDashboard["days"] = Array.from({ length: 30 }, (_, index) => {
		const date = offsetDashboardDate(today, index);
		return { date, status: statuses.get(date) ?? "missing" };
	});
	return { today, catalog, consecutivePublishedDays, days };
}
