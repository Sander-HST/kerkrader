import { getQuery } from "h3";
import { listChallengesForMonth } from "../../../repositories/challenges";
import { requireAdmin } from "../../../utils/admin-auth";
import { requireChallengeMonth } from "../../../utils/challenge-validation";
import { getAmsterdamDate } from "../../../../app/game/dailyDate";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const month = requireChallengeMonth(getQuery(event).month);
	const challenges = await listChallengesForMonth(month, event);
	return {
		month,
		today: getAmsterdamDate(),
		entries: challenges.map(({ id, status, version, source }) => ({ date: id, status, version, source: source ?? "manual" })),
	};
});
