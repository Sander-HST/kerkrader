// CloudFront invokes this entry point.
// eslint-disable-next-line no-unused-vars
function handler(event) {
	var request = event.request;
	var uri = request.uri;

	// These paths belong to other origins, not the static-site shell.
	if (/^\/(?:api|media|maps)(?:\/|$)/.test(uri)) {
		return request;
	}
	if (/^\/admin\/kerken\/[\w-]+\/?$/.test(uri) && !/^\/admin\/kerken\/nieuw\/?$/.test(uri)) {
		request.uri = "/200.html";
	} else if (uri === "/") {
		request.uri = "/index.html";
	} else if (!uri.split("/").pop().includes(".")) {
		request.uri = uri.replace(/\/$/, "") + "/index.html";
	}
	return request;
}
