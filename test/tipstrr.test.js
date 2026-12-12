import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTipstrr, parseMarket, zonedToUtc } from '../src/tipstrr/parse.js';
import { footballFair, findPreview, horseMins, sameName } from '../src/tipstrr/eval.js';
import { formatFootballTip, formatHorseAck, formatHorseMins } from '../src/tipstrr/format.js';

const HORSE = `NEW TIP ALERT

🏇ACTIVE Betting Hub🏇

Saturday 12 December
12:12 Lingfield

The Noble Butler (Each way)
Stake: 10/10
29.00 with bet365

View Tip

SPEEDYBET`;

const FOOT = `NEW TIP ALERT

⚽SVB Tips⚽

Tai Po v Lee Man Warriors
Premier League
Saturday 12 December 07:00

Both teams to score - No

Stake: 5/10
2.50 with 888Sport

View Tip

SPEEDYBET`;

const now = new Date('2026-12-11T22:48:00Z');

test('ló-tipp felismerése (brit idő → UTC)', () => {
  const t = parseTipstrr(HORSE, now);
  assert.equal(t.kind, 'horse');
  assert.equal(t.tipster, 'ACTIVE Betting Hub');
  assert.equal(t.venue, 'Lingfield');
  assert.equal(t.selection, 'The Noble Butler');
  assert.equal(t.betType, 'Each way');
  assert.equal(t.odds, 29);
  assert.equal(t.book, 'bet365');
  assert.equal(t.stake, '10/10');
  assert.equal(t.start.toISOString(), '2026-12-12T12:12:00.000Z');
});

test('focitipp felismerése', () => {
  const t = parseTipstrr(FOOT, now);
  assert.equal(t.kind, 'football');
  assert.equal(t.home, 'Tai Po');
  assert.equal(t.away, 'Lee Man Warriors');
  assert.equal(t.league, 'Premier League');
  assert.deepEqual(t.market, { kind: 'btts', side: 'no' });
  assert.equal(t.odds, 2.5);
  assert.equal(t.start.toISOString(), '2026-12-12T07:00:00.000Z');
});

test('nyári időszámítás: London UTC+1', () => {
  assert.equal(zonedToUtc(2026, 6, 1, 15, 0).toISOString(), '2026-07-01T14:00:00.000Z');
});

test('piacok', () => {
  assert.deepEqual(parseMarket('Match winner - Arsenal'), { kind: '1x2', team: 'Arsenal' });
  assert.deepEqual(parseMarket('Match result - Draw'), { kind: '1x2', team: 'draw' });
  assert.deepEqual(parseMarket('Over/Under 2.5 - Over'), { kind: 'total', side: 'over', line: 2.5 });
  assert.deepEqual(parseMarket('Draw no bet - Leeds'), { kind: 'dnb', team: 'Leeds' });
  assert.equal(parseMarket('Corners - Over 9.5').kind, 'other');
  assert.equal(parseTipstrr('valami más üzenet'), null);
});

const pv = { home_team: 'Tai Po', away_team: 'Lee Man', commence_time: '2026-12-12T07:00:00Z', data: { pH: 0.5, pD: 0.25, pA: 0.25, btts: 0.6, lam: 2.6 } };

test('foci: előzetes keresése és fair esély', () => {
  const t = parseTipstrr(FOOT, now);
  assert.equal(findPreview(t, [pv]), pv);
  assert.ok(Math.abs(footballFair(t.market, pv, t) - 0.4) < 1e-9);
  assert.equal(footballFair({ kind: '1x2', team: 'Tai Po' }, pv, t), 0.5);
  assert.ok(Math.abs(footballFair({ kind: 'dnb', team: 'Lee Man Warriors' }, pv, t) - 1 / 3) < 1e-9);
  const over = footballFair({ kind: 'total', side: 'over', line: 2.5 }, pv, t);
  assert.ok(over > 0.47 && over < 0.52);
  const msg = formatFootballTip(t, 0.4);
  assert.match(msg, /Mindkét csapat szerez gólt: nem/);
  assert.match(msg, /fair <b>2,50<\/b> · minimum <b>2,63<\/b> · a tipszter oddsán \+0,0%/);
  assert.match(msg, /minimum alatt/);
  assert.match(formatFootballTip(t, null), /nincs Pinnacle-modell/);
});

test('ló: futam és ló megtalálása, minimumok', () => {
  const t = parseTipstrr(HORSE, now);
  const runner = (name, lay) => ({ name, back: [{ bookmaker: 'bet365', price: lay - 1 }], lay: { win: [{ exchange: 'betfair', price: lay }], place: [] } });
  const ev = { venue: 'Lingfield', commence_time: '2026-12-12T12:12:00Z', markets: [{ key: 'each_way', outcomes: [
    runner('The Noble Butler (IRE)', 21), runner('Fav', 2.2), runner('B', 5), runner('C', 7), runner('D', 9), runner('E', 13), runner('F', 17), runner('G', 26)] }] };
  const res = horseMins(t, [ev]);
  assert.ok(res.runner);
  assert.ok(res.minTop3 < res.minWin);
  assert.equal(horseMins({ ...t, venue: 'Kempton' }, [ev]), null);
  assert.match(formatHorseAck(t), /Lingfield · 12\. 12\. 13:12/);
  const txt = formatHorseMins([{ tip: t, res }, { tip: { ...t, selection: 'X' }, res: null }]);
  assert.match(txt, /győz ≥ <b>\d+,\d\d<\/b> · Top 3 ≥ <b>\d+,\d\d<\/b>/);
  assert.match(txt, /nem találom az adatban/);
  assert.ok(sameName('The Noble Butler (IRE)', 'The Noble Butler'));
});
