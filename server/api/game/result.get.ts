import { currentGame, result } from "../../utils/game";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	return result((await currentGame(event)).session);
});
