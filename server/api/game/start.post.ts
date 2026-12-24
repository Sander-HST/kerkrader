import { startGame } from "../../utils/game";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	return startGame(event);
});
