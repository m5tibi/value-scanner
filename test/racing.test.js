import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harvilleTopK, analyzeRace, selectEwCandidates, formatRacingDigest, isUkIe } from '../src/racing/digest.js';

test('Harville: összegek (első: 1, első kettő: 2, első három: 3) és szimmetria', () => {
  const p = [0.4, 0.3, 0.2, 0.1];
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum(harvilleTopK(p, 1)) - 1) < 1e-9);
  assert.ok(Math.abs(sum(harvilleTopK(p, 2)) - 2) < 1e-9);
  assert.ok(Math.abs(sum(harvilleTopK(p, 3)) - 3) < 1e-9);
  const eq = harvilleTopK([0.25, 0.25, 0.25, 0.25], 3);
  eq.forEach((x) => assert.ok(Math.abs(x - 0.75) < 1e-9));
});

const runner = (name, back, lay, layPlace) => ({ name, back: [{ bookmaker: 'bet365', price: back, places: 3, place_fraction: 0.2 }],
  lay: { win: lay ? [{ exchange: 'betfair', price: lay }] : [], place: layPlace ? [{ exchange: 'betfair', price: layPlace, places: 3 }] : [] } });
const race = (venue, iso, n = 9) => ({ venue, commence_time: iso, markets: [{ key: 'each_way', outcomes:
  Array.from({ length: n }, (_, i) => runner(`Ló ${i + 1}`, 3 + i * 2, 3.2 + i * 2.2, i === 2 ? 2.6 : null)) }] });

test('futam-elemzés: árrés nélküli győzelmi esélyek összege 1', () => {
  const a = analyzeRace(race('Lingfield', '2026-12-12T13:40:00Z'));
  assert.equal(a.field, 9);
  assert.ok(Math.abs(a.runners.reduce((s, r) => s + r.pWin, 0) - 1) < 1e-9);
  assert.ok(a.runners.every((r) => r.pTop3 >= r.pWin));
});

test('kiválasztás: idő- és mezőnyszűrő, oddssáv, külföldi pálya ki', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  const evs = [race('Lingfield', '2026-12-12T13:40:00Z'), race('Ascot (AUS)', '2026-12-12T13:40:00Z'),
    race('Doncaster', '2026-12-12T13:00:00Z', 4), race('Kempton', '2026-12-12T20:00:00Z')];
  const out = selectEwCandidates(evs, { now });
  assert.deepEqual(out.map((r) => r.venue), ['Lingfield']);
  assert.ok(out[0].picks.every((p) => p.best.price >= 4 && p.best.price <= 20));
  assert.ok(out[0].picks.every((p) => p.minTop3 < p.minWin));
  assert.equal(isUkIe({ venue: 'Kochi (JPN)', commence_time: '2026-12-12T13:00:00Z' }), false);
});

test('formázás: minimumok tizedesvesszővel, tőzsdei helyezési ár', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  const t = formatRacingDigest(selectEwCandidates([race('Lingfield', '2026-12-12T13:40:00Z')], { now }), { label: 'december 12' });
  assert.match(t, /Lingfield<\/b> · 14:40 · 9 futó/);
  assert.match(t, /Top 3 ≥ <b>\d+,\d{2}<\/b>/);
  assert.match(t, /tőzsde hely 2,60/);
  assert.match(formatRacingDigest([]), /nincs brit\/ír futam/);
});

test('hiányos mezőny: kimarad (a meglévő lovak esélye túl magas lenne)', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  const partial = { venue: 'Wolverhampton', commence_time: '2026-12-12T14:18:00Z', markets: [{ key: 'each_way', outcomes:
    [5.5, 7.5, 9.5, 15, 17].map((p, i) => runner(`W${i}`, p, p + 0.5)) }] };
  assert.equal(selectEwCandidates([partial], { now, minField: 5 }).length, 0);
  const full = race('Lingfield', '2026-12-12T13:40:00Z');
  assert.equal(selectEwCandidates([full], { now }).length, 1);
});
