export default defineEventHandler(async (event) => {
	const date = getRouterParam(event, "date");

	// TODO: validate date is no later than today (allow users to guess for today and past dates, but not future dates)

	const index = Number(getRouterParam(event, "index"));

	const { lat, lng } = await readBody(event);

	// TODO: Implement game engine logic

	return "insert result here lol";
});
