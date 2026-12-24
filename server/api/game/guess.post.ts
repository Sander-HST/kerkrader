import { submitGuess } from "../../utils/game";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	return submitGuess(event, await readBody(event));
});
