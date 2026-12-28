import type { AdminDashboard } from "../../../app/types/admin-dashboard";
import { listChallengeStatusesFrom } from "../../repositories/challenges";
import { listChurches } from "../../repositories/churches";
import { requireAdmin } from "../../utils/admin-auth";
import { buildAdminDashboard, dashboardToday } from "../../utils/admin-dashboard";

export default defineEventHandler(async (event): Promise<AdminDashboard> => {
	await requireAdmin(event);
	const today = dashboardToday();
	const [churches, challenges] = await Promise.all([
		listChurches(event),
		listChallengeStatusesFrom(today, event),
	]);
	return buildAdminDashboard(
		today,
		churches,
		challenges,
		String(useRuntimeConfig(event).dynamodbUseLocal).toLowerCase() === "true",
	);
});
