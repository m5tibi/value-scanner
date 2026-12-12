import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRace, formatProbe, runOddsRelayProbe } from '../src/racing/oddsrelayProbe.js';

const race = {
  event_id: 'or_evt_1', sport_key: 'horse_racing', commence_time: '2026-12-12T13:30:00Z', venue: 'Ascot',
  markets: [{ key: 'each_way', outcomes: [
    { name: 'Persian Wind', back: [{ bookmaker: 'bet365', price: 9, places: 4, place_fraction: 0.2 }, { bookmaker: 'williamhill', price: 8.5, places: 3, place_fraction: 0.2 }],
      lay: { win: [{ exchange: 'smarkets', price: 9.4 }], place: [{ exchange: 'smarkets', price: 2.3, places: 4 }] } },
    { name: 'Fav', back: [{ bookmaker: 'bet365', price: 3, places: 4, place_fraction: 0.2 }], lay: { win: [{ exchange: 'smarkets', price: 3.1 }], place: [] } },
  ] }],
};

test('futam-összefoglaló: legjobb back, lay, irodák, rendezés odds szerint', () => {
  const s = summarizeRace(race);
  assert.equal(s.runners, 2);
  assert.deepEqual(s.books.sort(), ['bet365', 'williamhill']);
  assert.equal(s.top[0].name, 'Fav');
  assert.equal(s.top[1].best.price, 9);
  assert.equal(s.top[1].layPlace.price, 2.3);
});

test('próba: quote, események, élő adat → egy üzenet', async () => {
  const resp = (body, h = {}) => ({ ok: true, status: 200, json: async () => body, headers: { get: (n) => h[n] ?? null } });
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.includes('quote=true')) return resp({ cost: 120, remaining: 50000 });
    if (url.includes('/v2/events')) return resp({ data: [{ venue: 'Ascot' }, { venue: 'Dundalk' }] });
    return resp({ data: [race] }, { 'x-tokens-cost': '120', 'x-tokens-remaining': '49880' });
  };
  let msg = '';
  await runOddsRelayProbe({ key: 'k', notify: (t) => { msg = t; }, fetchFn });
  assert.equal(calls.length, 3);
  assert.match(msg, /Egy each-way hívás ára: <b>120<\/b>/);
  assert.match(msg, /lóversenyek \(UK\/IE\): <b>2<\/b> · pályák: Ascot, Dundalk/);
  assert.match(msg, /Persian Wind: back 9 \(bet365, 4 hely, 0.2\) · lay győz 9.4 · lay hely 2.3 \(4 hely\)/);
});

test('próba: drága hívásnál nem kér élő adatot; hibás kulcsnál hibaüzenet', async () => {
  const fetchFn = async (url) => ({ ok: !url.includes('bad'), status: 200, json: async () => (url.includes('quote') ? { cost: 9000 } : { data: [] }), headers: { get: () => null } });
  let msg = '';
  await runOddsRelayProbe({ key: 'k', notify: (t) => { msg = t; }, fetchFn });
  assert.doesNotMatch(msg, /Each-way adat/);
  const bad = async () => ({ ok: false, status: 401, json: async () => ({ error: 'invalid key' }), headers: { get: () => null } });
  await runOddsRelayProbe({ key: 'x', notify: (t) => { msg = t; }, fetchFn: bad });
  assert.match(msg, /HTTP 401/);
});
