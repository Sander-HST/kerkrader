export default defineEventHandler(() => ({
	date: new Date().toISOString().split("T")[0],
}));
