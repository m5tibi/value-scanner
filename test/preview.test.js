import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pOver, solveLambda, splitLambda, cdf, buildPreview, formatPreview } from '../src/preview.js';

test('Poisson: gólvonalból várható gólszám, 6+ gól esélye', () => {
  const l = solveLambda(2.5, 0.5);
  assert.ok(Math.abs(l - 2.67) < 0.02, `λ=${l}`);
  assert.ok(Math.abs(pOver(2.5, l) - 0.5) < 1e-6);
  const l35 = solveLambda(3.5, 0.5);
  assert.ok(Math.abs(1 - cdf(5, l35) - 0.17) < 0.02, '3,5-ös fővonalnál ~17% a 6+ gól');
  // negyed- és egész vonal is értelmezett
  assert.ok(pOver(2.75, 3) > pOver(3, 3) && pOver(2.75, 3) < pOver(2.5, 3));
});

test('λ szétosztása: erős hazai favoritnál a hazai várható gól nagyobb', () => {
  const [lh, la] = splitLambda(3.2, 0.75, 0.1);
  assert.ok(lh > 2 * la, `${lh} vs ${la}`);
  assert.ok(Math.abs(lh + la - 3.2) < 1e-9);
});

const ev = {
  id: 'e1', sport_key: 'soccer_germany_bundesliga', home_team: 'Bayern Munich', away_team: 'Union Berlin', commence_time: '2026-12-07T14:30:00Z',
  bookmakers: [
    { key: 'pinnacle', markets: [
      { key: 'h2h', outcomes: [{ name: 'Bayern Munich', price: 1.22 }, { name: 'Draw', price: 7.5 }, { name: 'Union Berlin', price: 12 }] },
      { key: 'totals', outcomes: [{ name: 'Over', point: 3.5, price: 1.9 }, { name: 'Under', point: 3.5, price: 1.95 }, { name: 'Over', point: 2.5, price: 1.36 }, { name: 'Under', point: 2.5, price: 3.2 }] },
    ] },
    { key: 'tippmixpro', markets: [
      { key: 'totals', outcomes: [{ name: 'Over', point: 5.5, price: 7.5 }, { name: 'Under', point: 5.5, price: 1.05 }] },
      { key: 'h2h', outcomes: [{ name: 'Bayern Munich', price: 1.2 }, { name: 'Draw', price: 6.5 }, { name: 'Union Berlin', price: 11 }] },
    ] },
  ],
};

test('előzetes: eseményből modell, TippmixPro-oddsokkal', () => {
  const r = buildPreview(ev);
  assert.equal(r.data.line, 3.5, 'a fő vonal az, ahol az over/under a legkiegyenlítettebb');
  assert.ok(r.data.p6 > 0.14 && r.data.p6 < 0.22, `6+: ${r.data.p6}`);
  assert.ok(r.data.lh > 2.5 && r.data.la < 1, `${r.data.lh} / ${r.data.la}`);
  assert.ok(r.data.pH > 0.78);
  assert.equal(r.data.tmp.over55, 7.5);
  assert.equal(buildPreview({ ...ev, sport_key: 'basketball_nba' }), null);
});

test('előzetes poszt: rovatok a kínálat szerint, 💎 ha a magyar odds a fair fölött', () => {
  const r = buildPreview(ev);
  const t = formatPreview([r, { ...r, event_id: 'e2', home_team: 'Hull City', away_team: 'Stoke City', data: { ...r.data, p6: 0.04, btts: 0.4, pH: 0.4, pA: 0.3 } }], { dayLabel: 'december 7' });
  assert.match(t, /📋 <b>Napi meccselőzetes – december 7<\/b>/);
  assert.match(t, /Sok gól \(5,5 felett\)<\/b>\n1\. Bayern Munich – Union Berlin/);
  assert.doesNotMatch(t, /Hull City/, 'küszöb alatti meccs nem kerül be');
  assert.match(t, /🇭🇺 7,50 💎/);                 // 7,5 × ~17% > 1
  assert.match(t, /A nap favoritjai<\/b>\n1\. Bayern Munich – Union Berlin/);
  assert.match(t, /nem számít bele a statisztikába/);
  assert.equal(formatPreview([]), null);
});

import { conflicts, selectPreview, previewConflict } from '../src/preview.js';

test('ellentmondás: sok gól ↔ gólszám alatt; BTTS ↔ 2,5 alatt; favorit ↔ döntetlen/ellenfél', () => {
  assert.equal(conflicts('goals', { market: 'totals', outcome_name: 'Under', point: 3.5 }), true);
  assert.equal(conflicts('goals', { market: 'totals', outcome_name: 'Over', point: 2.5 }), false);
  assert.equal(conflicts('btts', { market: 'totals', outcome_name: 'Under', point: 2.5 }), true);
  assert.equal(conflicts('btts', { market: 'totals', outcome_name: 'Under', point: 3.5 }), false);
  assert.equal(conflicts('fav:Bayern Munich', { market: 'h2h', outcome_name: 'Draw' }), true);
  assert.equal(conflicts('fav:Bayern Munich', { market: 'h2h', outcome_name: 'Union Berlin' }), true);
  assert.equal(conflicts('fav:Bayern Munich', { market: 'h2h', outcome_name: 'Bayern Munich' }), false);
  assert.equal(conflicts('fav:Bayern Munich', { market: 'spreads', outcome_name: 'Union Berlin', point: 2.5 }), true);
});

test('előzetes ↔ tippek mindkét irányban', () => {
  const r = buildPreview(ev);
  // 1) már kiment egy "3,5 gól alatt" tipp → a meccs nem kerül a "Sok gól" rovatba, a favoritok közé igen
  const s1 = selectPreview([r], { tipsByEvent: { e1: [{ market: 'totals', outcome_name: 'Under', point: 3.5 }] } });
  assert.equal(s1.goals.length, 0);
  assert.equal(s1.favs.length, 1);
  // 2) az előzetes után: a listázott meccsre gólszám-alatt vagy döntetlen tipp nem mehet ki nyilvánosan
  const { listed } = selectPreview([r]);
  assert.deepEqual(listed.e1.sort(), ['fav:Bayern Munich', 'goals']);
  assert.equal(previewConflict(listed, { event_id: 'e1', market: 'totals', outcome_name: 'Under', point: 2.5 }), true);
  assert.equal(previewConflict(listed, { event_id: 'e1', market: 'h2h', outcome_name: 'Draw' }), true);
  assert.equal(previewConflict(listed, { event_id: 'e1', market: 'totals', outcome_name: 'Over', point: 3.5 }), false);
  assert.equal(previewConflict(listed, { event_id: 'masik', market: 'h2h', outcome_name: 'Draw' }), false);
});

test('csendes nap: ha egyik rovat sem telik meg, rovatonként a legjobb 3 (enyhébb határral) és jelzés', () => {
  const r = buildPreview(ev);
  const mk = (id, p6, btts, pH) => ({ ...r, event_id: id, home_team: `H${id}`, away_team: `A${id}`, data: { ...r.data, p6, btts, pH, pA: 0.2 } });
  const rows = [mk('a', 0.08, 0.55, 0.62), mk('b', 0.07, 0.53, 0.5), mk('c', 0.03, 0.40, 0.4)];
  const s = selectPreview(rows);
  assert.equal(s.quiet, true);
  assert.deepEqual(s.goals.map((x) => x.event_id), ['a', 'b']);
  assert.deepEqual(s.favs.map((x) => x.r.event_id), ['a']);
  assert.match(formatPreview(rows), /Csendesebb nap/);
  assert.equal(selectPreview(rows, { fallback: false }).goals.length, 0);
});
