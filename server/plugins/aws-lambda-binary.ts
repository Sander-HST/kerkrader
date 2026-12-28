interface LambdaRequest {
	event?: {
		isBase64Encoded?: boolean;
		body?: unknown;
	};
	body?: unknown;
}

export function restoreLambdaBase64Body<T extends LambdaRequest>(request: T): T {
	if (
		request?.event?.isBase64Encoded === true &&
		typeof request.event.body === "string"
	) {
		request.body = Buffer.from(request.event.body, "base64");
	}
	return request;
}

export default defineNitroPlugin((nitroApp) => {
	const localCall = nitroApp.localCall;
	nitroApp.localCall = (request) =>
		localCall(restoreLambdaBase64Body(request));
});
