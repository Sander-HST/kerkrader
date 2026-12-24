import { nextRound } from "../../utils/game";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	return nextRound(event, await readBody(event));
});
