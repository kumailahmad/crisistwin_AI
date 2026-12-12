/** Coordinates as text, or "Location pending" when the reporter gave none. */
export function formatCoords(lat: number | null | undefined, lon: number | null | undefined, digits = 4): string {
  if (lat === null || lat === undefined || lon === null || lon === undefined) return "Location pending";
  return `${lat.toFixed(digits)}, ${lon.toFixed(digits)}`;
}

export function hasCoords<T extends { latitude: number | null; longitude: number | null }>(
  x: T
): x is T & { latitude: number; longitude: number } {
  return x.latitude !== null && x.longitude !== null;
}
