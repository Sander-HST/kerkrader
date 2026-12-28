import assert from "node:assert/strict";
import test from "node:test";

globalThis.defineNitroPlugin = (plugin) => plugin;
const { restoreLambdaBase64Body } = await import("../server/plugins/aws-lambda-binary.ts");

test("API Gateway v2 base64 request bodies are restored to exact bytes", () => {
	const original = Buffer.from([0, 255, 128, 13, 10]);
	const request = {
		event: { isBase64Encoded: true, body: original.toString("base64") },
		body: original.toString("utf8"),
	};

	restoreLambdaBase64Body(request);

	assert.ok(Buffer.isBuffer(request.body));
	assert.deepEqual(request.body, original);
});

test("ordinary Lambda and local requests are unchanged", () => {
	const plain = { event: { isBase64Encoded: false, body: "plain" }, body: "plain" };
	const missing = { event: {}, body: "missing" };

	assert.equal(restoreLambdaBase64Body(plain).body, "plain");
	assert.equal(restoreLambdaBase64Body(missing).body, "missing");
});
