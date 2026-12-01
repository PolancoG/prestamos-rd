/** Geographic helpers used by the client map, routes and visit proof. */

export interface Coordinate {
  lat: number;
  lng: number;
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in meters. */
export function distanceMeters(a: Coordinate, b: Coordinate): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatCoordinates(coordinate: Coordinate): string {
  return `${coordinate.lat.toFixed(6)}, ${coordinate.lng.toFixed(6)}`;
}

/** External map link, only opened on explicit user action. */
export function mapUrl(coordinate: Coordinate): string {
  return `https://www.openstreetmap.org/?mlat=${coordinate.lat.toFixed(6)}&mlon=${coordinate.lng.toFixed(6)}#map=18/${coordinate.lat.toFixed(6)}/${coordinate.lng.toFixed(6)}`;
}

export function directionsUrl(coordinate: Coordinate): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${coordinate.lat},${coordinate.lng}`;
}

/** Approximate bounds check for the Dominican Republic (sanity check only). */
export function isInDominicanRepublic(lat: number, lng: number): boolean {
  return lat >= 17.4 && lat <= 20.1 && lng >= -72.1 && lng <= -68.2;
}
