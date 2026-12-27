import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRecords, topics } from '../src/tippmix/client.js';

test('TippmixPro: valódi ligalista-rekordokból meccs + 1X2 odds', () => {
  const recs = JSON.parse(readFileSync(new URL('./fixtures-tmp-league.json', import.meta.url)));
  const [m] = parseRecords(recs);
  assert.equal(m.name, 'Charlton - Lincoln City');
  assert.equal(m.markets[0].name, '1X2 - Rendes játékidő');
  assert.equal(m.markets[0].outcomes.length, 3);
  assert.ok(m.markets[0].outcomes.every((o) => o.odds > 1));
});

test('TippmixPro: témák', () => {
  assert.equal(topics.tournaments(1, 77), '/sports/2901/hu/tournaments/1/77');
  assert.equal(topics.matchOdds('1'), '/sports/2901/hu/1/match-odds/market-group/NEPSZERU');
});

import { toBookmaker, pairEvents, makeTmpFeed, countryFor } from '../src/tippmix/feed.js';
import { scanEvents } from '../src/scanner.js';

const league = JSON.parse(readFileSync(new URL('./fixtures-tmp-league.json', import.meta.url)));
const tmpMatch = league.find((r) => r._type === 'MATCH');
const ev = (over = {}) => ({
  id: 'e1', sport_key: 'soccer_efl_champ', home_team: 'Charlton Athletic', away_team: 'Lincoln City',
  commence_time: new Date(tmpMatch.startTime).toISOString(),
  bookmakers: [{ key: 'pinnacle', last_update: new Date(tmpMatch.startTime - 3600e3).toISOString(), markets: [
    { key: 'h2h', outcomes: [{ name: 'Charlton Athletic', price: 2.9 }, { name: 'Draw', price: 3.3 }, { name: 'Lincoln City', price: 2.6 }] },
    { key: 'totals', outcomes: [{ name: 'Over', point: 2.5, price: 2.05 }, { name: 'Under', point: 2.5, price: 1.85 }] },
  ] }],
  ...over,
});

test('TippmixPro: ország a sport_key-ből', () => {
  assert.equal(countryFor('soccer_efl_champ').name, 'Anglia');
  assert.equal(countryFor('soccer_germany_bundesliga2').name, 'Németország');
  assert.equal(countryFor('soccer_uefa_champs_league').intl, true);
  assert.equal(countryFor('icehockey_nhl').name, 'USA'); // 2026-12-27 óta a jégkorong is párosítható
  assert.equal(countryFor('tennis_atp_aus_open')?.name ?? null, null);
});

test('TippmixPro: párosítás csapatnév + idő alapján (Charlton – Charlton Athletic)', () => {
  const [m] = parseRecords(league);
  assert.equal(pairEvents([ev()], [m]).length, 1);
  assert.equal(pairEvents([ev({ commence_time: new Date(tmpMatch.startTime + 3 * 3600e3).toISOString() })], [m]).length, 0);
  assert.equal(pairEvents([ev({ home_team: 'Lincoln City', away_team: 'Charlton Athletic' })], [m]).length, 0, 'fordított sorrend nem');
});

test('TippmixPro: piacok átfordítása (1X2 → h2h, gólszám → totals, DNB → spreads@0)', () => {
  const tm = { name: 'Charlton - Lincoln City', start: new Date(tmpMatch.startTime), markets: [
    { type: '1X2', part: 'Rendes játékidő', outcomes: [{ name: 'Charlton', odds: 2.68 }, { name: 'Döntetlen', odds: 3.25 }, { name: 'Lincoln City', odds: 2.59 }] },
    { type: 'Gólszám', part: 'Rendes játékidő', outcomes: [{ name: 'Több, mint 2.5', line: 2.5, kind: 'Total Score Over', odds: 2.2 }, { name: 'Kevesebb, mint 2.5', line: 2.5, kind: 'Total Score Under', odds: 1.7 }] },
    { type: 'gólszám', part: 'Rendes játékidő', outcomes: [{ name: 'Charlton: Több, mint 1.5', line: 1.5, kind: 'Team Score Over/Under', odds: 2.4 }] },
    { type: 'Gólszám', part: '1. félidő', outcomes: [{ name: 'Több, mint 0.5', line: 0.5, kind: 'Total Score Over', odds: 1.4 }] },
    { type: 'Döntetlennél a tét visszajár', part: 'Rendes játékidő', outcomes: [{ name: 'Charlton', odds: 1.95 }, { name: 'Lincoln City', odds: 1.85 }] },
  ] };
  const bm = toBookmaker(tm, ev(), new Date(tmpMatch.startTime - 3600e3));
  const h2h = bm.markets.find((m) => m.key === 'h2h');
  assert.deepEqual(h2h.outcomes.map((o) => o.name), ['Charlton Athletic', 'Draw', 'Lincoln City']);
  const tot = bm.markets.find((m) => m.key === 'totals');
  assert.deepEqual(tot.outcomes, [{ name: 'Over', point: 2.5, price: 2.2 }, { name: 'Under', point: 2.5, price: 1.7 }], 'csapat- és félidős gólszám nem');
  assert.deepEqual(bm.markets.find((m) => m.key === 'spreads').outcomes.map((o) => o.point), [0, 0]);

  // A szkenner a "tippmixpro" irodát önálló lágy irodaként kezeli: 2.20 a fair ~2.1 felett value
  const e = { ...ev(), bookmakers: [...ev().bookmakers, bm] };
  const r = scanEvents([e], { sharpBook: 'pinnacle', softBooks: ['tippmixpro'], minEdge: 0.02, maxEdge: 0.3, minOdds: 1.3, maxOdds: 5,
    maxStalenessSec: 600, minMinutesToStart: 0, devigMethod: 'power' }, new Date(tmpMatch.startTime - 3600e3));
  const over = r.signals.find((s) => s.market === 'totals' && s.outcome_name === 'Over');
  assert.ok(over, 'Over 2.5 @2.20 value');
  assert.equal(over.soft_book, 'tippmixpro');
});

test('TippmixPro-feed: ligakeresés az országlistából, gyorsítótár, meccs-dúsítás (kamu kapcsolattal)', async () => {
  const state = new Map();
  const db = { getState: async (k) => state.get(k) ?? null, setState: async (k, v) => { state.set(k, v); } };
  const calls = [];
  const fake = { dump: async (topic) => {
    calls.push(topic);
    if (topic === '/sports/2901/hu/tournaments/1/77') return [{ _type: 'TOURNAMENT', id: 'T1', name: 'Angol Liga bajnokság 2026/2027', venueName: 'Anglia', numberOfUpcomingMatches: 24 }];
    if (/tournaments\/1\/\d+$/.test(topic)) return [];
    if (topic.includes('tournament-aggregator')) return league;
    if (topic.includes('match-odds')) return league;
    return [];
  }, close() {} };
  const feed = makeTmpFeed({ db, connect: async () => fake });
  const now = new Date(tmpMatch.startTime - 3600e3);
  const r = await feed.enrich('soccer_efl_champ', [ev()], now);
  assert.equal(r.paired, 1);
  assert.ok(r.events[0].bookmakers.some((b) => b.key === 'tippmixpro'));
  assert.equal(JSON.parse(state.get('tmp_league_map')).soccer_efl_champ.tid, 'T1');
  calls.length = 0;
  await feed.enrich('soccer_efl_champ', [ev()], now); // második kör: nincs újra ország- és ligakeresés
  assert.ok(!calls.some((t) => /tournaments\/1\//.test(t)));
  assert.equal((await feed.enrich('icehockey_nhl', [ev()], now)).paired, 0);
});

test('TippmixPro kosár: "Ki nyeri?" → h2h, Pontszám → totals, ázsiai hendikep → spreads (valódi NBA-piacnevek)', () => {
  const tm = { name: 'Philadelphia - Miami', home: 'Philadelphia', away: 'Miami', start: new Date('2026-11-26T00:00:00Z'), markets: [
    { type: 'Ki nyeri?', part: 'Hosszabbítással', outcomes: [{ name: 'Philadelphia', odds: 1.83 }, { name: 'Miami', odds: 2.01 }] },
    { type: '1X2', part: 'Rendes játékidő', outcomes: [{ name: 'Philadelphia', odds: 1.89 }, { name: 'Döntetlen', odds: 14 }, { name: 'Miami', odds: 2.09 }] },
    { type: 'Pontszám', part: 'Hosszabbítással', outcomes: [{ name: 'Több, mint 238.5', line: 238.5, kind: 'Total Score Over', odds: 1.91 }, { name: 'Kevesebb, mint 238.5', line: 238.5, kind: 'Total Score Under', odds: 1.88 },
      { name: 'Miami: Több, mint 118.5', line: 118.5, kind: 'Team Score Over/Under', odds: 1.84 }] },
    { type: 'Ázsiai hendikep', part: 'Hosszabbítással', outcomes: [{ name: 'Miami (+1.5)', line: 1.5, kind: 'Handicap Winner With Money Back On Draw', odds: 1.85 }, { name: 'Philadelphia (-1.5)', line: -1.5, kind: 'Handicap Winner With Money Back On Draw', odds: 1.95 }] },
  ] };
  const e = { id: 'n1', sport_key: 'basketball_nba', home_team: 'Philadelphia 76ers', away_team: 'Miami Heat', commence_time: '2026-11-26T00:00:00Z', bookmakers: [] };
  assert.equal(pairEvents([e], [tm]).length, 1);
  const bm = toBookmaker(tm, e);
  assert.deepEqual(bm.markets.find((m) => m.key === 'h2h').outcomes, [{ name: 'Philadelphia 76ers', price: 1.83 }, { name: 'Miami Heat', price: 2.01 }]);
  assert.deepEqual(bm.markets.find((m) => m.key === 'totals').outcomes, [{ name: 'Over', point: 238.5, price: 1.91 }, { name: 'Under', point: 238.5, price: 1.88 }]);
  assert.deepEqual(bm.markets.find((m) => m.key === 'spreads').outcomes, [{ name: 'Miami Heat', point: 1.5, price: 1.85 }, { name: 'Philadelphia 76ers', point: -1.5, price: 1.95 }]);
  assert.equal(countryFor('basketball_nba').name, 'USA');
  assert.equal(countryFor('basketball_euroleague').intl, true);
});

test('TippmixPro jégkorong: csak a „Teljes esemény” (hosszabbítással) piacok (a 60 perces 1X2/gólszám kimarad)', () => {
  const tm = { name: 'Boston - Toronto', home: 'Boston', away: 'Toronto', start: new Date('2027-01-10T00:00:00Z'), markets: [
    { type: '1X2', part: 'Rendes játékidő', outcomes: [{ name: 'Boston', odds: 2.2 }, { name: 'Döntetlen', odds: 4.2 }, { name: 'Toronto', odds: 2.8 }] },
    { type: 'Gólszám', part: 'Rendes játékidő', outcomes: [{ name: 'Több, mint 5.5', line: 5.5, kind: 'Total Score Over', odds: 1.95 }, { name: 'Kevesebb, mint 5.5', line: 5.5, kind: 'Total Score Under', odds: 1.8 }] },
    { type: 'Ki nyeri?', part: 'Teljes esemény', outcomes: [{ name: 'Boston', odds: 1.72 }, { name: 'Toronto', odds: 2.1 }] },
    { type: 'gólszám', part: 'Teljes esemény', outcomes: [{ name: 'Boston: Több, mint 3.5', line: 3.5, kind: 'Team Score Over/Under', odds: 1.9 }] },
    { type: 'Pontszám', part: 'Teljes esemény', outcomes: [{ name: 'Több, mint 6.5', line: 6.5, kind: 'Total Score Over', odds: 2.05 }, { name: 'Kevesebb, mint 6.5', line: 6.5, kind: 'Total Score Under', odds: 1.75 }] },
    { type: 'Gólszám', part: 'Teljes esemény', outcomes: [{ name: 'Több, mint 6.5', line: 6.5, kind: 'Total Score Over', odds: 2.0 }] },
    { type: 'Hendikep', part: 'Rendes játékidő', outcomes: [{ name: 'Boston (-1.5)', line: -1.5, odds: 2.9 }, { name: 'Toronto (+1.5)', line: 1.5, odds: 1.4 }] },
    { type: 'Ázsiai hendikep', part: 'Teljes esemény', outcomes: [{ name: 'Boston (-1.5)', line: -1.5, odds: 2.6 }, { name: 'Toronto (+1.5)', line: 1.5, odds: 1.5 }] },
  ] };
  const e = { id: 'h1', sport_key: 'icehockey_nhl', home_team: 'Boston Bruins', away_team: 'Toronto Maple Leafs', commence_time: '2027-01-10T00:00:00Z', bookmakers: [] };
  const bm = toBookmaker(tm, e);
  assert.deepEqual(bm.markets.find((m) => m.key === 'h2h').outcomes, [{ name: 'Boston Bruins', price: 1.72 }, { name: 'Toronto Maple Leafs', price: 2.1 }]);
  assert.deepEqual(bm.markets.find((m) => m.key === 'totals').outcomes, [{ name: 'Over', point: 6.5, price: 2.05 }, { name: 'Under', point: 6.5, price: 1.75 }]);
  assert.deepEqual(bm.markets.find((m) => m.key === 'spreads').outcomes, [{ name: 'Boston Bruins', point: -1.5, price: 2.6 }, { name: 'Toronto Maple Leafs', point: 1.5, price: 1.5 }]);
  assert.equal(countryFor('icehockey_nhl').name, 'USA');
  assert.equal(countryFor('icehockey_liiga').name, 'Finnország');
});

test('TippmixPro jégkorong: ha csak rendes játékidős piac van, semmit nem vesz át', () => {
  const tm = { name: 'A - B', home: 'A', away: 'B', start: new Date(), markets: [
    { type: '1X2', part: 'Rendes játékidő', outcomes: [{ name: 'A', odds: 2 }, { name: 'Döntetlen', odds: 4 }, { name: 'B', odds: 3 }] }] };
  assert.equal(toBookmaker(tm, { sport_key: 'icehockey_ahl', home_team: 'A', away_team: 'B' }).markets.length, 0);
});
