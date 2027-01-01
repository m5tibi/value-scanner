import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPublicSignal, formatDailyResults, publicStake, yesterdayRange, leagueName, sportEmoji, isLowTier } from '../src/public.js';

const sigBase = {
  sport_key: 'soccer_sweden_superettan', home_team: 'Örgryte', away_team: 'Brage', commence_time: new Date(Date.now() + 125 * 60e3).toISOString(),
  market: 'totals', outcome_name: 'Over', point: 2.5, soft_book: 'onexbet', soft_odds: 2.12, fair_odds: 2.073, fair_prob: 1 / 2.073, edge: 0.023, min_odds: 2.11,
};
const sig = sigBase;

test('előfizetői jelzés: arculat, másolható nevek, küszöb, tét egységben, iroda NÉLKÜL', () => {
  const t = formatPublicSignal(sig, { id: 42, titles: { soccer_sweden_superettan: 'Superettan' }, stake: { unitPct: 1 } });
  assert.match(t, /💎 <b>Mondom a Tutit! · Value<\/b> · #42/);
  assert.match(t, /⚽ Foci · Superettan/);
  assert.match(t, /<code>Örgryte<\/code> – <code>Brage<\/code>/);
  assert.match(t, /2 óra 5 perc múlva|2 óra 4 perc múlva/);
  assert.match(t, /Odds most: <b>2\.12<\/b> · fair: 2\.07 · előny: <b>\+2,3%<\/b>/);
  assert.match(t, /≥ 2\.11/);
  assert.match(t, /Tét: <b>[\d,]+ egység<\/b>/);
  assert.doesNotMatch(t, /onexbet|1xBet|papír/i);
  assert.match(t, /18\+/);
  const imp = formatPublicSignal(sig, { id: 42, improvedFrom: '2.05' });
  assert.match(imp, /^🔔 <b>Jobb odds érhető el<\/b> \(eddig 2\.05\)/);
});

test('tét: negyed-Kelly, legalább 0,25 egység, felső korláttal', () => {
  const sig = { ...sigBase, sport_key: 'soccer_epl' }; // élvonal: nincs felezés
  assert.equal(publicStake(sig), 0.5);                                        // Kelly 2,0% -> negyed 0,51 -> 0,5 E
  assert.equal(publicStake({ ...sig, soft_odds: 2.3, fair_prob: 0.5 }), 2.75); // Kelly 11,5% -> negyed 2,88 -> 2,75 E
  assert.equal(publicStake({ ...sig, soft_odds: 4.2, fair_prob: 0.243 }), 0.25); // nagyon kicsi Kelly -> minimum 0,25 E
  assert.equal(publicStake({ ...sig, soft_odds: 2.6, fair_prob: 0.6 }), 3);    // korlát
});

test('liga-név és emoji', () => {
  assert.equal(leagueName('soccer_germany_liga3'), 'Germany Liga3');
  assert.equal(leagueName('x', { x: 'X liga' }), 'X liga');
  assert.equal(sportEmoji('icehockey_nhl'), '🏒');
});

test('napi eredményposzt: lista, mérleg, 30 napos CLV', () => {
  const rows = [
    { ...sig, result: 'nyert', profit: 1.12, home_score: 2, away_score: 1, public_no: 1 },
    { ...sig, home_team: 'A', away_team: 'B', market: 'h2h', outcome_name: 'A', point: null, sport_key: 'basketball_nba', result: 'vesztett', profit: -1 },
    { ...sig, home_team: 'C', away_team: 'D', result: null, profit: null },
  ];
  const t = formatDailyResults(rows, { elszamolt: 33, profit: -4.74, atlag_clv: 0.031, pozitiv_clv_arany: 0.852 }, { dayLabel: 'november 8-i' });
  assert.match(t, /november 8-i eredmények/);
  assert.match(t, /✅ #1 Örgryte – Brage · Több mint 2\.5.* @2\.12 → nyert \(2–1\)/);
  assert.match(t, /❌ A – B · A győzelem \(hosszabbítással\) @2\.12 → vesztett/);
  assert.match(t, /1 nyert \/ 1 vesztett<\/b> · 1 még nincs elszámolva/);
  assert.match(t, /Profit: <b>\+0,12 egység<\/b>/);
  assert.match(t, /CLV: <b>\+3,1%<\/b> · pozitív CLV: 85,2%/);
  assert.match(t, /A csatorna utolsó 30 napja/);
  assert.doesNotMatch(t, /összes jelzése/);
});

test('napi eredményposzt: friss csatornánál az eddigi összes tipp', () => {
  const t = formatDailyResults([{ ...sig, result: 'nyert', profit: 0.91, public_no: 26 }],
    { elszamolt: 20, nyert: 11, vesztett: 9, profit: 2.5, atlag_clv: null, since: '2026-11-11T10:00:00Z', days: 30 }, { dayLabel: 'november 16-i' });
  assert.match(t, /A csatorna eddigi tippjei<\/b> \(november 11 óta\)/);
  assert.match(t, /20 elszámolt tipp · 11 nyert \/ 9 vesztett · profit \+2,50 egység · ROI \+12,5%/);
  assert.doesNotMatch(t, /CLV: <b>/);
});

test('tegnapi nap határai budapesti idő szerint (téli időszámítás)', () => {
  const { start, end, label } = yesterdayRange(new Date('2026-11-09T08:30:00Z'));
  assert.equal(start.toISOString(), '2026-11-07T23:00:00.000Z');
  assert.equal(end.toISOString(), '2026-11-08T23:00:00.000Z');
  assert.equal(label, 'november 8-i');
  const s = yesterdayRange(new Date('2026-07-15T10:00:00Z'));          // nyári idő
  assert.equal(s.start.toISOString(), '2026-07-13T22:00:00.000Z');
});

test('tét: alsóbb osztály / kupa -> fél tét, és a felső korlát mindig érvényes', () => {
  const cup = { ...sig, sport_key: 'soccer_france_coupe_de_france', soft_odds: 2.05, fair_prob: 1 / 1.91 };
  const full = publicStake({ ...cup, sport_key: 'soccer_epl' }, { maxUnits: 3 });
  const half = publicStake(cup, { maxUnits: 3 });
  assert.ok(half <= full / 2 + 1e-9 && half >= 0.25, `${half} vs ${full}`);
  assert.equal(publicStake({ ...sig, sport_key: 'soccer_epl', soft_odds: 2.6, fair_prob: 0.6 }, { maxUnits: 1 }), 1);
  assert.equal(publicStake(cup, { maxUnits: 1 }) <= 1, true);
  assert.equal(isLowTier('soccer_brazil_serie_b'), true);
  assert.equal(isLowTier('soccer_uefa_nations_league'), false);
  assert.equal(isLowTier('soccer_epl'), false);
});

test('válogatottak neve magyarul, klubnevekhez nem nyúl', async () => {
  const { huName } = await import('../src/names.js');
  assert.equal(huName('Hungary'), 'Magyarország');
  assert.equal(huName('Bosnia & Herzegovina'), 'Bosznia-Hercegovina');
  assert.equal(huName('Hungary U21'), 'Magyarország U21');
  assert.equal(huName('Real Madrid'), 'Real Madrid');
  assert.equal(huName('Dinamo Bucharest'), 'Dinamo Bucharest');
  const t = formatDailyResults([{ ...sig, sport_key: 'soccer_uefa_nations_league', market: 'h2h', home_team: 'Hungary', away_team: 'Northern Ireland',
    outcome_name: 'Northern Ireland', point: null, soft_odds: 4.5, result: 'vesztett', profit: -1, home_score: 1, away_score: 1, public_no: 33 }],
    null, { dayLabel: 'november 17-i' });
  assert.match(t, /#33 Magyarország – Észak-Írország · Észak-Írország győzelem \(1X2, rendes játékidő\)/);
});

test('nyilvános jelzés: TippmixPro-forrásnál "magyar irodánál is elérhető" sor, irodanév nélkül', () => {
  const t = formatPublicSignal({ ...sig, source: 'tmp', soft_book: 'tippmixpro' }, { id: 5 });
  assert.match(t, /🇭🇺 Ez az odds magyar irodánál is elérhető/);
  assert.doesNotMatch(t, /tippmix/i);
  assert.doesNotMatch(formatPublicSignal(sig, { id: 6 }), /magyar irodánál/);
});

test('napi eredményposzt: minden tipp benne van, hosszú napon több üzenetre bomlik', async () => {
  const { splitMessage } = await import('../src/public.js');
  const rows = Array.from({ length: 60 }, (_, i) => ({ ...sig, result: i % 2 ? 'nyert' : 'vesztett', profit: i % 2 ? 1 : -1, public_no: 100 + i, home_score: 1, away_score: 0 }));
  const t = formatDailyResults(rows, null, { dayLabel: 'november 29-i' });
  assert.doesNotMatch(t, /és még/);
  assert.match(t, /#159 /);
  const parts = splitMessage(t, 1500);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1500));
  assert.match(parts[1], /^<i>\(folytatás\)<\/i>/);
  assert.equal(parts.join('\n').match(/#1\d\d /g).length, 60);
  assert.deepEqual(splitMessage('rövid'), ['rövid']);
});

test('napi eredményposzt: profit az ajánlott tétekkel is (napi és összesített)', () => {
  const rows = [
    { ...sig, result: 'vesztett', profit: -1, public_stake: 1, public_no: 227 },
    { ...sig, result: 'nyert', profit: 1.03, public_stake: 0.5, public_no: 228 },
    { ...sig, result: 'nyert', profit: 0.68, public_stake: 0.75, public_no: 231 },
    { ...sig, result: 'vesztett', profit: -1, public_stake: 0.75, public_no: 232 },
  ];
  const t = formatDailyResults(rows, { elszamolt: 233, nyert: 110, vesztett: 120, profit: 5.5, atlag_clv: 0.023, pozitiv_clv_arany: 0.68, tet: 124.25, profit_tet: 8.53, since: '2026-11-12T10:00:00Z' }, { dayLabel: 'november 30-i' });
  assert.match(t, /Profit: <b>-0,29 egység<\/b>/);
  assert.match(t, /Az ajánlott tétekkel: <b>-0,72 egység<\/b> <i>\(a bankroll -0,72%-a\)<\/i>/);
  assert.match(t, /Az ajánlott tétekkel: <b>\+8,53 egység<\/b> · ROI \+6,9%/);
});

test('fő és extra tipp: jelölés, extra tipp legfeljebb 0,25 egység, napi posztban 🔸', async () => {
  const { publicTier } = await import('../src/public.js');
  const stake = { unitPct: 1, kellyFraction: 0.25, maxUnits: 1, core: [1.5, 2.49], extraMaxUnits: 0.25 };
  const fo = { ...sig, soft_odds: 2.12, fair_odds: 1.95, fair_prob: 1 / 1.95, edge: 0.087 };
  const ex = { ...sig, soft_odds: 3.9, fair_odds: 3.5, fair_prob: 1 / 3.5, edge: 0.114 };
  assert.equal(publicTier(fo, stake.core), 'fo');
  assert.equal(publicTier(ex, stake.core), 'extra');
  assert.equal(publicStake(ex, stake), 0.25);
  assert.match(formatPublicSignal(fo, { id: 1, stake }), /⭐ <b>Fő tipp<\/b>/);
  const t = formatPublicSignal(ex, { id: 2, stake });
  assert.match(t, /🔸 <b>Extra tipp<\/b>/);
  assert.match(t, /Tét: <b>0,25 egység<\/b>/);
  const d = formatDailyResults([{ ...ex, result: 'vesztett', profit: -1, public_no: 2 }, { ...fo, result: 'nyert', profit: 1.12, public_no: 1 }], null, { dayLabel: 'x', core: stake.core });
  assert.match(d, /❌ 🔸 #2 /);
  assert.match(d, /✅ #1 /);
  assert.match(d, /🔸 = extra tipp/);
});

test('napi eredmények: tipp nélküli napon rövid jelzés + összesítő', () => {
  const t = formatDailyResults([], { elszamolt: 284, nyert: 130, vesztett: 151, profit: 15.03, atlag_clv: 0.023, pozitiv_clv_arany: 0.679, tet: 147, profit_tet: 11.34, since: '2026-11-12T10:00:00Z' }, { dayLabel: 'december 11-i', core: [1.5, 2.49] });
  assert.match(t, /december 11-i eredmények/);
  assert.match(t, /nem volt a küszöböt elérő tipp/);
  assert.doesNotMatch(t, /Napi mérleg/);
  assert.match(t, /284 elszámolt tipp/);
  assert.match(t, /\+15,03 egység/);
});

test('napi poszt: bónusznap-sor, ha tegnap nem volt tipp és a tagok +1 napot kaptak', () => {
  const t = formatDailyResults([], { elszamolt: 0 }, { dayLabel: 'december 24-i', bonusDay: true });
  assert.match(t, /Tegnap nem volt a küszöböt elérő tipp/);
  assert.match(t, /🎁 <b>Mivel tegnapra nem volt tipp, minden előfizető és VIP-tag hozzáférése 1 nappal meghosszabbodott<\/b>/);
  assert.doesNotMatch(formatDailyResults([], { elszamolt: 0 }, { dayLabel: 'december 24-i' }), /🎁/);
});

test('napi poszt: ha tegnap ment ki tipp, de a meccse később lesz, nem írja, hogy nem volt tipp', () => {
  const one = formatDailyResults([], { elszamolt: 0 }, { dayLabel: 'december 29-i', postedLater: 1 });
  assert.match(one, /Tegnap kezdődő meccsre nem volt tippünk\. A tegnap kiküldött tipp meccse később lesz – az a saját napja összesítőjében szerepel\./);
  assert.doesNotMatch(one, /nem volt a küszöböt elérő tipp/);
  const two = formatDailyResults([], { elszamolt: 0 }, { dayLabel: 'december 29-i', postedLater: 2 });
  assert.match(two, /kiküldött 2 tipp meccse később lesz – azok a saját napjuk összesítőjében szerepelnek\./);
});

test('TippmixPro-ár a külföldi jelzéshez: vonal-egyezés, és csak a minimum felett jelenik meg', async () => {
  const { tmpPriceFor } = await import('../src/public.js');
  const events = [{ id: 'e1', bookmakers: [{ key: 'tippmixpro', markets: [
    { key: 'h2h', outcomes: [{ name: 'Arsenal', price: 1.95 }, { name: 'Draw', price: 3.4 }, { name: 'Chelsea', price: 3.9 }] },
    { key: 'totals', outcomes: [{ name: 'Over', point: 2.5, price: 1.88 }, { name: 'Under', point: 2.5, price: 1.9 }] },
  ] }] }];
  assert.equal(tmpPriceFor(events, { event_id: 'e1', market: 'h2h', outcome_name: 'Arsenal' }), 1.95);
  assert.equal(tmpPriceFor(events, { event_id: 'e1', market: 'totals', outcome_name: 'Over', point: 2.5 }), 1.88);
  assert.equal(tmpPriceFor(events, { event_id: 'e1', market: 'totals', outcome_name: 'Over', point: 3.5 }), null);
  assert.equal(tmpPriceFor(events, { event_id: 'e2', market: 'h2h', outcome_name: 'Arsenal' }), null);
  const base = { ...sig, source: 'oa', min_odds: 1.9 };
  assert.match(formatPublicSignal({ ...base, tmp_odds: 1.95 }, { id: 1 }), /TippmixPrón is megjátszható: <b>1\.95<\/b> \(min\. 1\.90\)/);
  assert.doesNotMatch(formatPublicSignal({ ...base, tmp_odds: 1.85 }, { id: 1 }), /TippmixPrón/);
  assert.doesNotMatch(formatPublicSignal({ ...base, tmp_odds: null }, { id: 1 }), /TippmixPrón/);
});
