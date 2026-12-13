import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseResults, settleOne, formatSettlement } from '../src/racing/results.js';

const body = { races: [
  { venue: 'Lingfield', start_time: '2026-12-12T12:12:00Z', status: 'final', placings: [
    { position: 1, name: 'Winner' }, { position: 2, name: 'Pitch And Toss' }, { position: 3, name: 'Tiger' }, { position: 4, name: 'The Noble Butler (IRE)' }] },
  { venue: 'Cheltenham', start_time: '2026-12-12T13:15:00Z', status: 'interim', results: [{ finish_position: 1, runner_name: 'Kalista Love' }] },
  { venue: 'Ascot', start_time: '2026-12-12T13:00:00Z', runners: [] },
] };

test('eredmények felismerése többféle mezőnévvel', () => {
  const r = parseResults(body);
  assert.equal(r.length, 2);
  assert.equal(r[0].placings.length, 4);
  assert.equal(r[1].final, false);
  assert.equal(r[1].placings[0].name, 'Kalista Love');
});

test('elszámolás: helyezett, vesztes, nem indult, még nem végleges', () => {
  const races = parseResults(body);
  const row = (horse, venue = 'Lingfield', t = '2026-12-12T12:12:00Z') => ({ horse, venue, start_time: t });
  assert.deepEqual(settleOne(row('Pitch And Toss'), races), { position: 2, status: 'placed' });
  assert.deepEqual(settleOne(row('Winner'), races), { position: 1, status: 'won' });
  assert.deepEqual(settleOne(row('The Noble Butler'), races), { position: 4, status: 'lost' });
  assert.deepEqual(settleOne(row('Ghost'), races), { position: null, status: 'lost' });
  assert.equal(settleOne(row('Kalista Love', 'Cheltenham', '2026-12-12T13:15:00Z'), races), null);
  assert.equal(settleOne(row('X', 'Kempton'), races), null);
});

test('összesítő üzenet', () => {
  const settled = [
    { row: { source: 'lista', horse: 'A', venue: 'L', min_top3: 3, min_win: 10 }, res: { position: 2, status: 'placed' } },
    { row: { source: 'lista', horse: 'B', venue: 'L', min_top3: 2.5, min_win: 8 }, res: { position: 5, status: 'lost' } },
    { row: { source: 'tipstrr', horse: 'The Noble Butler', venue: 'Lingfield', min_top3: null, min_win: null }, res: { position: 4, status: 'lost' } },
  ];
  const t = formatSettlement({ label: 'december 12', settled, open: 1, totals: [{ source: 'lista', n: 2, top3: 1, top3_profit: 1, top3_n: 2, win_profit: -2, win_n: 2 }] });
  assert.match(t, /Lista-jelöltek<\/b>: 2 ló · Top 3-ban: 1 \(50%\) · győztes: 0/);
  assert.match(t, /Top 3 \+1,00 · győztes -2,00 egység/);
  assert.match(t, /The Noble Butler \(Lingfield\): 4\. hely ❌/);
  assert.match(t, /Még nincs végleges eredmény: 1 ló/);
  assert.match(t, /Lista: 2 ló · Top 3 1 · Top 3 profit \+1,00 \(ROI \+50,0%\)/);
});

test('több lista: a teljes sorrend számít, a visszalépők külön', () => {
  const b = { races: [{ venue: 'Cheltenham', start_time: '2026-12-12T13:15:00Z', status: 'final',
    placings: [{ position: 1, name: 'A' }, { position: 2, name: 'B' }, { position: 3, name: 'C' }],
    finishing_order: [{ position: 1, name: 'A' }, { position: 2, name: 'B' }, { position: 3, name: 'C' }, { position: 4, name: 'D' }, { position: 5, name: 'E' }],
    scratchings: [{ name: 'Gone' }] }] };
  const races = parseResults(b);
  assert.equal(races[0].placings.length, 5);
  const row = (horse) => ({ horse, venue: 'Cheltenham', start_time: '2026-12-12T13:15:00Z' });
  assert.deepEqual(settleOne(row('E'), races), { position: 5, status: 'lost' });
  assert.deepEqual(settleOne(row('Gone'), races), { position: null, status: 'nr' });
  assert.deepEqual(settleOne(row('Pulled Up'), races), { position: null, status: 'lost' });
});
