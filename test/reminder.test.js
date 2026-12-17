// Kezdés előtti emlékeztető és meccs utáni eredményjelzés a nyilvános csatornába.
import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  ODDS_API_KEY: 'x', DATABASE_URL: 'postgres://teszt', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'PRIVAT', PUBLIC_CHAT_ID: 'NYILVANOS',
  PUBLIC_REMINDER_MIN: '30', TMP_ENABLED: '0', PREVIEW_ENABLED: '0', PUBLIC_QUIET_HOURS: '',
});
const { formatReminder, formatResults } = await import('../src/public.js');
const { remindersOnce, resultsOnce } = await import('../src/index.js');

const now = new Date('2026-12-16T17:00:00Z');
const base = {
  sport_key: 'soccer_epl', home_team: 'Arsenal', away_team: 'Chelsea', market: 'totals', outcome_name: 'Over', point: 2.5,
  soft_odds: 2.12, min_odds: 2.05, public_stake: 0.5, public_no: 41, soft_book: 'onexbet',
};

test('emlékeztető: sorszám, kezdés, perc, minimum odds, tét – iroda nélkül', () => {
  const t = formatReminder([{ ...base, commence_time: '2026-12-16T17:25:00Z' }], { now });
  assert.match(t, /⏰ <b>Hamarosan kezdődik<\/b>/);
  assert.match(t, /<b>#41<\/b> Arsenal – Chelsea/);
  assert.match(t, /18:25 \(25 perc múlva\)/);
  assert.match(t, /≥ 2\.05/);
  assert.match(t, /0,5 egység/);
  assert.doesNotMatch(t, /onexbet|1xbet|pinnacle/i);
  assert.equal(formatReminder([]), '');
});

test('eredményjelzés: ikon, eredmény, profit az ajánlott téttel, tizedesvesszővel', () => {
  const t = formatResults([
    { ...base, commence_time: '2026-12-16T15:00:00Z', home_score: 2, away_score: 1, result: 'nyert', profit: 1.12 },
    { ...base, public_no: 42, public_stake: null, home_team: 'Ajax', away_team: 'PSV', home_score: 0, away_score: 0, result: 'vesztett', profit: -1 },
  ]);
  assert.match(t, /🏁 <b>Lefutott tippek<\/b>/);
  assert.match(t, /✅ <b>#41<\/b> Arsenal – Chelsea \(2–1\)/);
  assert.match(t, /→ <b>nyert<\/b> · \+0,56 egység/);
  assert.match(t, /❌ <b>#42<\/b> Ajax – PSV \(0–0\)/);
  assert.match(t, /→ <b>vesztett<\/b> · -1,00 egység/);
  assert.doesNotMatch(t, /onexbet/i);
});

function fakeDb(rows) {
  const marked = { reminded: [], results: [] };
  return {
    marked,
    publicDueReminders: async (from, to) => rows.filter((r) => !r.reminded && new Date(r.commence_time) > from && new Date(r.commence_time) <= to),
    markReminded: async (ids) => { marked.reminded.push(...ids); rows.forEach((r) => { if (ids.includes(r.id)) r.reminded = true; }); },
    publicNewResults: async (since) => rows.filter((r) => r.settled_at && !r.posted && new Date(r.settled_at) > since),
    markResultPosted: async (ids) => { marked.results.push(...ids); rows.forEach((r) => { if (ids.includes(r.id)) r.posted = true; }); },
  };
}

test('emlékeztető: egyszer megy ki; a frissen kiküldött tippről nem szól, de megjelöli', async () => {
  const rows = [
    { ...base, id: 1, commence_time: '2026-12-16T17:20:00Z', public_posted_at: '2026-12-16T10:00:00Z' },
    { ...base, id: 2, public_no: 42, commence_time: '2026-12-16T17:25:00Z', public_posted_at: '2026-12-16T16:50:00Z' }, // friss
    { ...base, id: 3, public_no: 43, commence_time: '2026-12-16T19:00:00Z', public_posted_at: '2026-12-16T10:00:00Z' }, // még messze
  ];
  const db = fakeDb(rows), sent = [];
  const publicNotify = async (t) => { sent.push(t); return true; };
  assert.equal(await remindersOnce({ db, publicNotify, now }), 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /#41/);
  assert.doesNotMatch(sent[0], /#42|#43/);
  assert.deepEqual(db.marked.reminded, [1, 2]);
  assert.equal(await remindersOnce({ db, publicNotify, now }), 0);
  assert.equal(sent.length, 1);
});

test('eredményjelzés: csak a friss elszámolások, egyszer', async () => {
  const rows = [
    { ...base, id: 1, settled_at: '2026-12-16T16:30:00Z', result: 'nyert', profit: 1.12, home_score: 2, away_score: 1 },
    { ...base, id: 2, public_no: 40, settled_at: '2026-12-15T10:00:00Z', result: 'vesztett', profit: -1 }, // régi
    { ...base, id: 3, public_no: 44 }, // még nincs elszámolva
  ];
  const db = fakeDb(rows), sent = [];
  const publicNotify = async (t) => { sent.push(t); return true; };
  assert.equal(await resultsOnce({ db, publicNotify, now }), 1);
  assert.match(sent[0], /#41/);
  assert.doesNotMatch(sent[0], /#40|#44/);
  assert.equal(await resultsOnce({ db, publicNotify, now }), 0);
});
