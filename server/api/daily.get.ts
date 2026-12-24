export default defineEventHandler(async (event) => {
	return {
		date: new Date().toISOString().split("T")[0],
	};
});
