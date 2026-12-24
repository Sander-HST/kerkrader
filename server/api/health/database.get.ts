import { DescribeTableCommand } from "@aws-sdk/client-dynamodb";
import { dynamoDbClient } from "../../utils/dynamodb";

export default defineEventHandler(async (event) => {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);

	try {
		await dynamoDbClient.send(
			new DescribeTableCommand({ TableName: dynamodbChurchesTable }),
		);
		return { status: "ok" };
	} catch (error) {
		console.error("DynamoDB health check failed", error);
		throw createError({
			statusCode: 503,
			statusMessage: "Database unavailable",
		});
	}
});
