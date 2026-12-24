import {
	DynamoDBClient,
	type DynamoDBClientConfig,
} from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

const runtimeConfig = useRuntimeConfig();
const useLocal = String(runtimeConfig.dynamodbUseLocal).toLowerCase() === "true";

if (useLocal && !runtimeConfig.dynamodbEndpoint) {
	throw new Error(
		"NUXT_DYNAMODB_ENDPOINT is required when NUXT_DYNAMODB_USE_LOCAL=true.",
	);
}

const clientConfig: DynamoDBClientConfig = {
	region: runtimeConfig.awsRegion,
	...(runtimeConfig.dynamodbEndpoint
		? { endpoint: runtimeConfig.dynamodbEndpoint }
		: {}),
	...(useLocal
		? {
				credentials: {
					accessKeyId: "local",
					secretAccessKey: "local",
				},
			}
		: {}),
};

const dynamoDbClient = new DynamoDBClient(clientConfig);

export const dynamoDbDocumentClient = DynamoDBDocumentClient.from(dynamoDbClient);
export { dynamoDbClient };
