# Live data: 3D map, weather and earthquakes

The `/live` screen ("Live" in the bottom nav) shows a 3D map of Balochistan with live public data. Every number on it comes from a named source with a timestamp. When a source is down, the screen says so and shows nothing in its place (or the last good copy, clearly marked stale). It never shows a guess.

## Sources

| Data | Source | Refresh | Server cache | Licence / terms |
|---|---|---|---|---|
| Current weather + 3-day forecast for all 26 district centroids | [Open-Meteo](https://open-meteo.com) forecast API (one batched request) | every 10 min | 10 min | Data CC BY 4.0, attribution shown on screen. The free endpoint is **non-commercial**; for commercial use set `OPEN_METEO_API_KEY` (customer-api.open-meteo.com). |
| Earthquakes M2.5+ in the last 30 days (bbox 24–32.6°N, 60.5–70.9°E) | [USGS FDSN event service](https://earthquake.usgs.gov/fdsnws/event/1/) | every 5 min | 5 min | US public domain |
| Active alerts, verified reports (7 days), responses under way | CrisisTwin's own database (`GET /api/v1/live/overview`) | every 1 min | – | – |
| Satellite imagery basemap | Esri World Imagery | – | – | Esri terms; attribution shown on map |
| 3D terrain | AWS Terrain Tiles (Mapzen, terrarium encoding) | – | – | See the AWS Open Data registry entry |

The page also refreshes when the tab becomes visible again.

## API

- `GET /api/v1/live/weather` returns `{ data, fetched_at, stale, error }`
- `GET /api/v1/live/earthquakes` returns the same shape
- `GET /api/v1/live/overview` returns counts from the platform's own data

If a source fails and no previous copy exists, the endpoint returns **503** with the reason.

## Weather "watches" are not official warnings

The watch chips (heavy rain ≥ 25 mm/day, heat ≥ 45 °C, wind ≥ 50 km/h, thunderstorm codes) are computed from the Open-Meteo forecast. They are **not** PMD/NDMA/PDMA warnings, and the screen says so. Official alerts come only from the admin alert workflow.

## Map engine

MapLibre GL v6 (`maplibre-gl`). v6 loads its tile worker as a separate file. `scripts/copy-maplibre-worker.mjs` copies it to `public/vendor/` on `predev` and `prebuild`, and the map calls `setWorkerUrl()`. Without this step the map stays blank with "Worker failed to load". Users who prefer reduced motion get no auto-orbit. Phones use touch gestures (pinch, two-finger rotate and tilt) instead of the zoom buttons.
