import { currentGame, currentPrompt } from "../../utils/game";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	const game = await currentGame(event);
	return { session: game.session, prompt: await currentPrompt(game, event) };
});
