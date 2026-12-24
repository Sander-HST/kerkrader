import { clearGameCookie } from "../../utils/game";
import { isDevGameResetEnabled } from "../../utils/dev-game-reset";

export default defineEventHandler((event) => {
	const config = useRuntimeConfig(event);
	if (!isDevGameResetEnabled(
		import.meta.dev && process.env.NODE_ENV === "development",
		String(config.public.devGameResetEnabled).toLowerCase() === "true",
		String(config.dynamodbUseLocal).toLowerCase() === "true",
		config.dynamodbEndpoint,
	)) {
		throw createError({ statusCode: 404, statusMessage: "Not Found" });
	}
	setHeader(event, "Cache-Control", "no-store");
	clearGameCookie(event);
	return { reset: true };
});
