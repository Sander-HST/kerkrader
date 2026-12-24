const amsterdamDateFormatter = new Intl.DateTimeFormat("en-US", {
	timeZone: "Europe/Amsterdam",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

function formatAmsterdamDate(date: Date): string {
	const parts = amsterdamDateFormatter.formatToParts(date);
	const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
	return `${values.year}-${values.month}-${values.day}`;
}

export function getAmsterdamDate(date = new Date()): string {
	return formatAmsterdamDate(date);
}

export function millisecondsUntilNextAmsterdamDay(now = new Date()): number {
	const today = formatAmsterdamDate(now);
	let low = now.getTime();
	let high = low + 48 * 60 * 60 * 1000;

	while (high - low > 1) {
		const middle = Math.floor((low + high) / 2);
		if (formatAmsterdamDate(new Date(middle)) === today) low = middle;
		else high = middle;
	}

	return high - now.getTime();
}
