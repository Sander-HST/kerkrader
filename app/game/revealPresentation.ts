import type { Coordinates } from "./models";

export function formatRevealDistance(distanceKm: number): string {
	if (distanceKm < 1) {
		return `${Math.round(distanceKm * 1000).toLocaleString("nl-NL")} meter`;
	}
	return `${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(distanceKm)} km`;
}

export function revealFeedback(distanceKm: number): string {
	if (distanceKm < 1) return "Heilige precisie!";
	if (distanceKm < 25) return "Wat een scherpe blik!";
	if (distanceKm < 100) return "Je zat in de buurt!";
	return "Een mooie ontdekkingsreis!";
}

export function revealPoints(guess: Coordinates, answer: Coordinates): [[number, number], [number, number]] {
	const longitude = answer.lng + ((((guess.lng - answer.lng) + 540) % 360) - 180);
	return [[guess.lat, longitude], [answer.lat, answer.lng]];
}
