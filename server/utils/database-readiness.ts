import { DescribeTableCommand } from "@aws-sdk/client-dynamodb";

export async function checkDatabaseReadiness(
	describe: (command: DescribeTableCommand) => Promise<{ Table?: { TableStatus?: string } }>,
	tables: string[],
): Promise<void> {
	await Promise.all(tables.map(async (table) => {
		const result = await describe(new DescribeTableCommand({ TableName: table }));
		if (result.Table?.TableStatus !== "ACTIVE") throw new Error("Table not active");
	}));
}
