import { dynamoDbClient } from "../../utils/dynamodb";
import { checkDatabaseReadiness } from "../../utils/database-readiness";

export default defineEventHandler(async (event) => {
	const { dynamodbChurchesTable, dynamodbChallengesTable } = useRuntimeConfig(event);

	try {
		await checkDatabaseReadiness(
			(command) => dynamoDbClient.send(command),
			[dynamodbChurchesTable, dynamodbChallengesTable],
		);
		return { status: "ok" };
	} catch {
		throw createError({
			statusCode: 503,
			statusMessage: "Database unavailable",
		});
	}
});
