export default defineEventHandler(async (event) => {
	getRouterParam(event, "date");

	// TODO: validate date is no later than today (allow users to guess for today and past dates, but not future dates)

	Number(getRouterParam(event, "index"));

	const { lat, lng } = await readBody(event);
	void lat;
	void lng;

	// TODO: Implement game engine logic

	return "insert result here lol";
});
