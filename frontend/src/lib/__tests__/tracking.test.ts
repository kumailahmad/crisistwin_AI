import assert from "node:assert/strict";
import test from "node:test";
import { newIncidentCode, normalizeTrackCode, TRACK_CODE_ALPHABET, type Store } from "../server/store";
import { generateGuestPin, recordTrackCodeFailure, trackCodeLocked } from "../server/auth";
import { UR } from "../i18n/ur";

test("tracking numbers are 5 easy characters and unique", () => {
  const store = { incidents: [] as { code: string }[] } as unknown as Store;
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) {
    const code = newIncidentCode(store);
    assert.match(code, new RegExp(`^[${TRACK_CODE_ALPHABET}]{5}$`));
    assert.ok(!seen.has(code));
    seen.add(code);
    (store.incidents as unknown as { code: string }[]).push({ code });
  }
  // No look-alike characters.
  assert.doesNotMatch(TRACK_CODE_ALPHABET, /[0O1IL2Z5S8B]/);
});

test("older tracking numbers still match after normalising", () => {
  assert.equal(normalizeTrackCode(" ct-261126-a1b2 "), "CT261126A1B2");
  assert.equal(normalizeTrackCode("k7 rx4"), "K7RX4");
});

test("guest PIN is 4 digits", () => {
  for (let i = 0; i < 50; i++) assert.match(generateGuestPin(), /^\d{4}$/);
});

test("a tracking number locks after 8 wrong PINs within an hour", () => {
  const code = "TESTLOCK";
  const t0 = 1_000_000;
  for (let i = 0; i < 7; i++) recordTrackCodeFailure(code, t0 + i);
  assert.equal(trackCodeLocked(code, t0 + 10), false);
  recordTrackCodeFailure(code, t0 + 11);
  assert.equal(trackCodeLocked(code, t0 + 12), true);
  assert.equal(trackCodeLocked(code, t0 + 3_700_000), false);
});

test("Urdu dictionary has no empty entries and keeps placeholders", () => {
  for (const [en, ur] of Object.entries(UR)) {
    assert.ok(ur.trim().length > 0, en);
    for (const ph of en.match(/\{\w+\}/g) ?? []) assert.ok(ur.includes(ph), `${en} → missing ${ph}`);
  }
});
