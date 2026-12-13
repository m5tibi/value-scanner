import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harvilleTopK, analyzeRace, selectEwCandidates, formatRacingDigest, isUkIe, betlabelEstimate } from '../src/racing/digest.js';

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
  const out = selectEwCandidates(evs, { now, blFilter: false });
  assert.deepEqual(out.map((r) => r.venue), ['Lingfield']);
  assert.ok(out[0].picks.every((p) => p.best.price >= 4 && p.best.price <= 20));
  assert.ok(out[0].picks.every((p) => p.minTop3 < p.minWin));
  assert.equal(isUkIe({ venue: 'Kochi (JPN)', commence_time: '2026-12-12T13:00:00Z' }), false);
});

test('formázás: minimumok tizedesvesszővel, tőzsdei helyezési ár', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  const t = formatRacingDigest(selectEwCandidates([race('Lingfield', '2026-12-12T13:40:00Z')], { now, blFilter: false }), { label: 'december 12', blFilter: false });
  assert.match(t, /Lingfield<\/b> · 14:40 · 9 futó/);
  assert.match(t, /Top 3 ≥ <b>\d+,\d{2}<\/b>/);
  assert.match(t, /tőzsde hely 2,60/);
  assert.match(formatRacingDigest([], { blFilter: false }), /nincs brit\/ír futam/);
  assert.match(formatRacingDigest([]), /becsült Betlabel-odds/);
});

test('hiányos mezőny: kimarad (a meglévő lovak esélye túl magas lenne)', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  const partial = { venue: 'Wolverhampton', commence_time: '2026-12-12T14:18:00Z', markets: [{ key: 'each_way', outcomes:
    [5.5, 7.5, 9.5, 15, 17].map((p, i) => runner(`W${i}`, p, p + 0.5)) }] };
  assert.equal(selectEwCandidates([partial], { now, minField: 5, blFilter: false }).length, 0);
  const full = race('Lingfield', '2026-12-12T13:40:00Z');
  assert.equal(selectEwCandidates([full], { now, blFilter: false }).length, 1);
});

test('Betlabel-becslés: a mért Navan-futam árai (Top 3 = 1 + (győz − 1) / 5,5)', () => {
  const bl = (w) => betlabelEstimate(w).top3.toFixed(2);
  assert.equal(bl(12), '3.00');     // Nine Toes Tim: 3
  assert.equal(bl(10), '2.64');     // Heron Hill: 2,625
  assert.equal(bl(8.5), '2.36');    // Klassical Kid: 2,375
  assert.equal(bl(6), '1.91');      // Ifuknowuknow: 1,909
});

test('Betlabel-szűrő: csak a becsült áron is value lovak maradnak', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  // Erős favorit + két közepes + esélytelenek: a Top 3 a középső lovaknál lehet value
  const mk = (name, back, lay) => runner(name, back, lay);
  const ev = { venue: 'Navan', commence_time: '2026-12-12T15:27:00Z', markets: [{ key: 'each_way', outcomes: [
    mk('Fav', 1.6, 1.62), mk('Second', 5, 5.2), mk('Mid', 9, 9.4), mk('Long1', 21, 26), mk('Long2', 26, 34), mk('Long3', 34, 46)] }] };
  const out = selectEwCandidates([ev], { now, minField: 5, minOdds: 2.5 });
  for (const r of out) for (const p of r.picks) assert.ok(p.okWin || p.okTop3);
  const t = formatRacingDigest(out);
  if (out.length) assert.match(t, /Betlabel kb\./);
});

test('Betlabel-szűrő: 5 futós futam kimarad (ott a Top 3 nem a képlettel árazott)', () => {
  const now = Date.parse('2026-12-12T09:00:00Z');
  const five = { venue: 'Wincanton', commence_time: '2026-12-12T14:26:00Z', markets: [{ key: 'each_way', outcomes:
    [[2.9, 3], [4, 4.2], [5, 5.3], [5.5, 5.8], [13, 15]].map(([b, l], i) => runner(`W${i}`, b, l)) }] };
  assert.equal(selectEwCandidates([five], { now, minField: 5, minOdds: 2.5 }).length, 0);
});

test('Betlabel-becslés: rövid oddsnál óvatosabb osztó (mért Carlisle-árak)', () => {
  assert.ok(Math.abs(betlabelEstimate(2.625).top3 - 1.222) < 0.02);   // Jezebel Eyes: 1,222
  assert.ok(Math.abs(betlabelEstimate(2.375).top3 - 1.167) < 0.03);   // Ilians Way: 1,167
  assert.ok(Math.abs(betlabelEstimate(8.5).top3 - 2.375) < 0.02);     // Watch Me Dance: 2,375
  assert.ok(Math.abs(betlabelEstimate(13).top3 - 3.25) < 0.1);        // Pether's Daisy: 3,25 (becslés 3,18)
});
