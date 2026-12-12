import assert from "node:assert/strict";
import test from "node:test";
import { cachedFeed, clearLiveCache } from "../server/live/cache";
import { buildUsgsUrl, parseUsgs } from "../server/live/earthquakes";
import { buildOpenMeteoUrl, computeWatches, describeWeatherCode, getPointWeather, parseOpenMeteo, roundForPrivacy } from "../server/live/weather";

const POINTS = [
  { name: "Quetta", lat: 30.18, lon: 66.99 },
  { name: "Gwadar", lat: 25.41, lon: 63.15 },
];

function location(temp: number, rain: number[]) {
  return {
    current: {
      time: "2026-12-12T11:00",
      temperature_2m: temp,
      apparent_temperature: temp - 1,
      relative_humidity_2m: 40,
      precipitation: 0,
      weather_code: 3,
      wind_speed_10m: 12,
      wind_gusts_10m: 20,
      is_day: 1,
    },
    daily: {
      time: ["2026-12-12", "2026-12-13", "2026-12-14"],
      weather_code: [3, 63, 95],
      temperature_2m_max: [18, 46, 20],
      temperature_2m_min: [5, 6, 7],
      precipitation_sum: rain,
      precipitation_probability_max: [10, 80, 90],
      wind_speed_10m_max: [20, 30, 55],
    },
  };
}

test("Open-Meteo: one batched URL for all districts, parsed per district with watches", () => {
  const url = new URL(buildOpenMeteoUrl(POINTS, {}));
  assert.equal(url.host, "api.open-meteo.com");
  assert.equal(url.searchParams.get("latitude"), "30.1800,25.4100");
  assert.equal(url.searchParams.get("timezone"), "Asia/Karachi");
  assert.equal(new URL(buildOpenMeteoUrl(POINTS, { OPEN_METEO_API_KEY: "k" })).host, "customer-api.open-meteo.com");

  const parsed = parseOpenMeteo([location(12, [0, 30, 2]), location(24, [0, 0, 0])], POINTS);
  assert.equal(parsed[0].district, "Quetta");
  assert.equal(parsed[0].temperature_c, 12);
  assert.equal(parsed[0].condition, "Overcast");
  assert.deepEqual(
    parsed[0].watches.map((w) => w.kind).sort(),
    ["extreme_heat", "heavy_rain", "strong_wind", "thunderstorm"]
  );
  assert.throws(() => parseOpenMeteo([location(1, [0, 0, 0])], POINTS), /1 locations for 2/);
  assert.equal(describeWeatherCode(null), "Unknown");
  assert.deepEqual(computeWatches([]), []);
});

test("Open-Meteo: missing values stay null instead of being filled in", () => {
  const [w] = parseOpenMeteo([{ current: { time: "x" }, daily: { time: ["2026-12-12"] } }], POINTS.slice(0, 1));
  assert.equal(w.temperature_c, null);
  assert.equal(w.daily[0].temp_max_c, null);
  assert.equal(w.condition, "Unknown");
});

test("USGS: bbox query and parsing keeps only well-formed events, newest first", () => {
  const url = new URL(buildUsgsUrl(new Date("2026-12-12T00:00:00Z"), 30, 2.5));
  assert.equal(url.searchParams.get("starttime"), "2026-11-12");
  assert.equal(url.searchParams.get("minmagnitude"), "2.5");
  const events = parseUsgs({
    features: [
      { id: "a", properties: { mag: 4.26, place: "20 km N of Khuzdar", time: Date.parse("2026-12-10T00:00:00Z") }, geometry: { coordinates: [66.6, 27.9, 10.04] } },
      { id: "b", properties: { mag: 3.1, place: "Quetta", time: Date.parse("2026-12-11T00:00:00Z") }, geometry: { coordinates: [67, 30.2, 5] } },
      { id: "bad", properties: { mag: 5 }, geometry: { coordinates: [1, 2] } },
    ],
  });
  assert.deepEqual(events.map((e) => e.id), ["b", "a"]);
  assert.equal(events[1].magnitude, 4.3);
  assert.equal(events[1].depth_km, 10);
});

test("live cache serves fresh data, then the last good copy marked stale when the source fails", async () => {
  clearLiveCache();
  let t = 0;
  const now = () => t;
  const first = await cachedFeed("k", 1000, async () => "v1", now);
  assert.equal(first.stale, false);
  t = 500;
  assert.equal((await cachedFeed("k", 1000, async () => "v2", now)).data, "v1", "within TTL");
  t = 2000;
  const stale = await cachedFeed("k", 1000, async () => Promise.reject(new Error("down")), now);
  assert.equal(stale.data, "v1");
  assert.equal(stale.stale, true);
  assert.equal(stale.error, "down");
  clearLiveCache();
  await assert.rejects(() => cachedFeed("k", 1000, async () => Promise.reject(new Error("down")), now));
});

test("my-location weather rounds the position to ~5 km before calling Open-Meteo", async () => {
  clearLiveCache();
  assert.equal(roundForPrivacy(30.1834), 30.2);
  assert.equal(roundForPrivacy(66.9912), 67);
  const urls: string[] = [];
  const fakeFetch = (async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(location(21, [0, 0, 0])), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const r = await getPointWeather(30.18341, 66.99127, "Quetta", fakeFetch);
  assert.equal(r.data.temperature_c, 21);
  assert.ok(urls[0].includes("latitude=30.2000") && urls[0].includes("longitude=67.0000"), urls[0]);
  assert.ok(!urls[0].includes("30.1834"), "precise coordinate must not be sent upstream");
  // Same ~5 km cell is served from cache, no second upstream call.
  await getPointWeather(30.19, 66.98, "Quetta", fakeFetch);
  assert.equal(urls.length, 1);
});

test("live cache stays bounded for many locations", async () => {
  clearLiveCache();
  for (let i = 0; i < 320; i++) await cachedFeed(`k${i}`, 60_000, async () => i);
  // Oldest keys were evicted; the newest are still served from cache.
  let calls = 0;
  await cachedFeed("k319", 60_000, async () => ++calls);
  await cachedFeed("k0", 60_000, async () => ++calls);
  assert.equal(calls, 1);
});
