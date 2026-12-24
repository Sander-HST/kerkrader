import type { Coordinates } from "./models";

const EARTH_RADIUS_KM = 6371.0088;

export function distanceInKm(from: Coordinates, to: Coordinates): number {
	const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
	const latitudeDelta = toRadians(to.lat - from.lat);
	const longitudeDelta = toRadians(to.lng - from.lng);
	const fromLatitude = toRadians(from.lat);
	const toLatitude = toRadians(to.lat);

	const haversine =
		Math.sin(latitudeDelta / 2) ** 2 +
		Math.cos(fromLatitude) *
			Math.cos(toLatitude) *
			Math.sin(longitudeDelta / 2) ** 2;

	return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export const MAX_ROUND_SCORE = 1000;
export const SCORE_DECAY_DISTANCE_KM = 250;

export function scoreForDistance(
	distanceKm: number,
	decayDistanceKm = SCORE_DECAY_DISTANCE_KM,
): number {
	if (!Number.isFinite(distanceKm) || distanceKm < 0) {
		throw new RangeError("Distance must be a finite, non-negative number.");
	}
	if (!Number.isFinite(decayDistanceKm) || decayDistanceKm <= 0) {
		throw new RangeError("Decay distance must be a positive, finite number.");
	}
	if (distanceKm === 0) return MAX_ROUND_SCORE;

	return Math.max(
		0,
		Math.min(
			MAX_ROUND_SCORE,
			Math.round(MAX_ROUND_SCORE * Math.exp(-distanceKm / decayDistanceKm)),
		),
	);
}
