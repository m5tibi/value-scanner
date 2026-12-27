import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectDigest, formatDigest, vipEdge } from '../src/digest.js';

const sig = (o) => ({
  event_id: 'e1', sport_key: 'soccer_efl_champ', home_team: 'Lincoln City', away_team: 'Stoke City',
  commence_time: '2026-12-12T19:45:00Z', market: 'h2h', outcome_name: 'Stoke City', point: null,
  soft_book: 'onexbet', soft_odds: 1.95, fair_odds: 1.84, fair_prob: 0.5435, edge: 0.06, source: 'oa', excluded: false, ...o,
});

test('VIP-küszöb: Over és a szigorú odds-sávok +5%, egyébként +3%', () => {
  assert.equal(vipEdge(sig({ market: 'totals' })), 0.05);
  assert.equal(vipEdge(sig({}), 1.6), 0.05);
  assert.equal(vipEdge(sig({}), 2.3), 0.05);
  assert.equal(vipEdge(sig({}), 1.9), 0.03);
});

test('szűrés: csak elérhető iroda, tiltott piac nélkül, elég előnnyel', () => {
  const rows = [
    sig({}),                                                             // jó: 1xBet, 1,95, +6%
    sig({ event_id: 'e2', soft_book: 'marathonbet' }),                   // nem fogadunk ott
    sig({ event_id: 'e3', source: 'tmp', soft_book: 'tippmixpro' }),     // TMP: jó
    sig({ event_id: 'e4', market: 'spreads', sport_key: 'basketball_euroleague', point: -3.5 }), // nem focis hendikep: nem
    sig({ event_id: 'e5', outcome_name: 'Draw' }),                       // döntetlen: tilos
    sig({ event_id: 'e6', market: 'totals', outcome_name: 'Under', point: 2.5 }), // Under: tilos
    sig({ event_id: 'e7', market: 'totals', outcome_name: 'Over', point: 2.5, edge: 0.04 }), // Over +4%: kevés
    sig({ event_id: 'e8', soft_odds: 1.6, edge: 0.04 }),                 // 1,50–1,69: +5% kell
    sig({ event_id: 'e9', soft_odds: 1.4, edge: 0.1 }),                  // 1,50 alatt
    sig({ event_id: 'e10', excluded: true }),                            // kizárt
  ];
  assert.deepEqual(selectDigest(rows).map((s) => s.event_id).sort(), ['e1', 'e3']);
});

test('meccsenként a legnagyobb előnyű jelzés, és a frissített (jelzett) oddsot nézi', () => {
  const rows = [sig({ edge: 0.04 }), sig({ outcome_name: 'Over', market: 'totals', point: 2.5, edge: 0.07 }),
    sig({ event_id: 'e2', edge: 0.01, notified_edge: 0.05, notified_odds: 1.95, notified_book: 'onexbet' })];
  const out = selectDigest(rows);
  assert.equal(out.length, 2);
  assert.equal(out[0].market, 'totals');
  assert.equal(out[1].event_id, 'e2');
});

test('formázás: VIP-minimum a fair × (1 + küszöb), tizedesvesszővel', () => {
  const t = formatDigest([sig({})], { dayLabel: 'december 12', titles: { soccer_efl_champ: 'Championship' } });
  assert.match(t, /90perc – mai value-jelöltek<\/b> \(december 12\)/);
  assert.match(t, /Championship · 20:45/);
  assert.match(t, /Odds: <b>1,95<\/b> · fair: 1,84 · előny: <b>\+6,0%<\/b>/);
  assert.match(t, /VIP-hez legalább: <b>1,90<\/b> · nullszaldó: 1,84/);
  assert.match(t, /1xBet-típusú iroda/);
});

test('formázás: üres nap', () => {
  assert.match(formatDigest([], { dayLabel: 'december 12' }), /nincs olyan value-jelzés/);
});

test('foci ázsiai hendikep: +5% kell, a DNB (0-s vonal) sima single', () => {
  const ah = (o) => sig({ market: 'spreads', outcome_name: 'Stoke City', ...o });
  assert.equal(vipEdge(ah({ point: -0.5 }), 1.95), 0.05);
  assert.equal(vipEdge(ah({ point: 0 }), 1.95), 0.03);
  const out = selectDigest([
    ah({ event_id: 'a1', point: -0.5, edge: 0.06 }),  // +6% ≥ +5%: jó
    ah({ event_id: 'a2', point: 0.25, edge: 0.04 }),  // +4% < +5%: kevés
    ah({ event_id: 'a3', point: 0, edge: 0.04 }),     // DNB +4% ≥ +3%: jó
  ]);
  assert.deepEqual(out.map((s) => s.event_id).sort(), ['a1', 'a3']);
  const txt = formatDigest(out);
  assert.match(txt, /ázsiai hendikep/);
  assert.match(txt, /döntetlennél visszajár/);
});
