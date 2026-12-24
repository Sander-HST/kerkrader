import { daily } from "../utils/game";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	const { challenge, prompts } = await daily(event);
	return { ...challenge, prompts };
});
