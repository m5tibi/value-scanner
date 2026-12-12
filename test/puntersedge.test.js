import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPuntersEdgeProbe, summarizeRace, runnerLegs } from '../src/racing/puntersedgeProbe.js';

const race = { race_id: 'r1', venue: 'Dundalk', start_time: '2026-12-12T18:15:00Z', places_paid: 3, runners: [
  { name: 'Divine Blue', bookmakers: [{ key: 'williamhill', win_price: 26, place_price: 6.0 }, { key: 'betway_uk', win_price: 29, place_price: 6.6 }] },
  { name: 'Fav', bookmakers: [{ key: 'williamhill', win_price: 2.5, place_price: 1.3 }] },
] };

test('irodánkénti árak felismerése és futam-összefoglaló', () => {
  assert.equal(runnerLegs(race.runners[0]).length, 2);
  const s = summarizeRace(race);
  assert.equal(s.top[0].name, 'Fav');
  assert.equal(s.top[1].best.win_price, 29);
  assert.equal(s.top[1].place, 6.6);
  assert.deepEqual(s.books.sort(), ['betway_uk', 'williamhill']);
});

test('próba: egy üzenet a futamokkal; hiba esetén hibaüzenet', async () => {
  let msg = '';
  const ok = async () => ({ ok: true, status: 200, json: async () => ({ races: [race] }), headers: { forEach: (f) => f('120', 'x-ratelimit-remaining') } });
  await runPuntersEdgeProbe({ key: 'k', notify: (t) => { msg = t; }, fetchFn: ok });
  assert.match(msg, /Következő futamok: <b>1<\/b> · pályák: Dundalk/);
  assert.match(msg, /Divine Blue: győz legjobb 29 \(betway_uk\) · hely legjobb 6.6 · 2 iroda/);
  assert.match(msg, /x-ratelimit-remaining=120/);
  const bad = async () => ({ ok: false, status: 403, json: async () => ({ error: 'no' }), headers: {} });
  await runPuntersEdgeProbe({ key: 'k', notify: (t) => { msg = t; }, fetchFn: bad });
  assert.match(msg, /HTTP 403/);
});
