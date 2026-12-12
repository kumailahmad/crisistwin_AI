import assert from "node:assert/strict";
import test from "node:test";
import { buildAssistantLiveContext } from "../server/assistantLive";
import { parseInline, parseSimpleMarkdown } from "../simpleMarkdown";

function meteo() {
  return {
    current: { time: "2026-12-12T10:00", temperature_2m: 14.2, relative_humidity_2m: 40, precipitation: 0, weather_code: 61, wind_speed_10m: 9, is_day: 1 },
    daily: {
      time: ["2026-12-12", "2026-12-13", "2026-12-14"],
      temperature_2m_max: [16, 15, 17],
      temperature_2m_min: [3, 2, 4],
      precipitation_sum: [1.2, 8.5, 0],
      precipitation_probability_max: [35, 80, 5],
      wind_speed_10m_max: [12, 20, 8],
      weather_code: [61, 63, 0],
    },
  };
}

function fakeFetch(handler: (url: string) => unknown): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = handler(url);
    if (body instanceof Error) throw body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

test("assistant live context: no location means weather is marked unavailable, never invented", async () => {
  const f = fakeFetch(() => new Error("must not be called"));
  const ctx = await buildAssistantLiveContext({ lat: null, lon: null, districtName: null }, f);
  assert.match((ctx.live_weather as { unavailable: string }).unavailable, /location/);
  assert.equal(ctx.recent_earthquakes_nearby, undefined);
});

test("assistant live context: upstream failure or timeout is reported, not fabricated", async () => {
  const down = fakeFetch(() => new Error("network down"));
  const ctx = await buildAssistantLiveContext({ lat: 27.1111, lon: 63.2222, districtName: null }, down);
  assert.match((ctx.live_weather as { unavailable: string }).unavailable, /unreachable/);
  assert.match((ctx.recent_earthquakes_nearby as { unavailable: string }).unavailable, /USGS unreachable/);

  // Open-Meteo never answers (until aborted); USGS fails fast so no hanging request stays cached.
  const hang = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).includes("open-meteo")) return Promise.reject(new Error("down"));
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  }) as typeof fetch;
  const t0 = Date.now();
  const slow = await buildAssistantLiveContext({ lat: 26.3333, lon: 64.4444, districtName: null }, hang, 50);
  assert.ok(Date.now() - t0 < 2000);
  assert.match((slow.live_weather as { unavailable: string }).unavailable, /timed out/);
});

test("assistant live context: GPS point gives real forecast numbers with source and quakes nearby", async () => {
  const now = Date.now();
  const f = fakeFetch((url) => {
    if (url.includes("open-meteo")) return meteo();
    if (url.includes("usgs")) {
      return {
        features: [
          { id: "near", properties: { mag: 4.6, place: "20 km N of Test", time: now - 86_400_000, url: null, tsunami: 0 }, geometry: { coordinates: [66.1, 29.9, 10] } },
          { id: "small", properties: { mag: 2.9, place: "tiny", time: now - 3_600_000, url: null, tsunami: 0 }, geometry: { coordinates: [66.0, 29.8, 10] } },
          { id: "far", properties: { mag: 5.0, place: "far away", time: now - 3_600_000, url: null, tsunami: 0 }, geometry: { coordinates: [61.0, 25.0, 10] } },
        ],
      };
    }
    return new Error(`unexpected ${url}`);
  });
  const ctx = await buildAssistantLiveContext({ lat: 29.7712, lon: 66.0133, districtName: "Testpur" }, f);
  const w = ctx.live_weather as { source: string; next_days: { day: string; rain_chance_pct: number; rain_mm: number }[]; now: { condition: string } };
  assert.match(w.source, /Open-Meteo/);
  assert.match(w.source, /not an official PMD/);
  assert.equal(w.next_days[0].day, "today");
  assert.equal(w.next_days[1].day, "tomorrow");
  assert.equal(w.next_days[1].rain_chance_pct, 80);
  assert.equal(w.next_days[1].rain_mm, 8.5);
  assert.ok(typeof ctx.today_pakistan === "string");
  const q = ctx.recent_earthquakes_nearby as { source: string; events: { magnitude: number }[] };
  assert.equal(q.source, "USGS");
  assert.deepEqual(q.events.map((e) => e.magnitude), [4.6]);
});

test("simple markdown: bold, bullets, numbered lists and headings", () => {
  const blocks = parseSimpleMarkdown("### Aaj ka mausam\nKal **80%** barish ka imkan.\n\n- Ghar par rahen\n* Nalon se door\n\n1. Pani jama karen\n2. Torch rakhen\n---");
  assert.equal(blocks[0].kind, "h");
  assert.equal(blocks[1].kind, "p");
  const para = blocks[1] as { kind: "p"; lines: { text: string; bold?: boolean }[][] };
  assert.deepEqual(para.lines[0].find((x) => x.bold), { text: "80%", bold: true });
  assert.equal(blocks[2].kind, "ul");
  assert.equal((blocks[2] as { items: unknown[] }).items.length, 2);
  assert.equal(blocks[3].kind, "ol");
  assert.equal(blocks.length, 4);
});

test("simple markdown: stray markers are stripped and nothing becomes HTML", () => {
  const parts = parseInline("Hello **world and <b>x</b> `code`");
  const text = parts.map((p) => p.text).join("");
  assert.equal(text, "Hello world and <b>x</b> code");
  assert.ok(parts.every((p) => !p.bold));
});
