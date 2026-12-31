// Kézi eredmény: az Odds API-eredmény nélküli ligák (pl. Mestis) tippjeinek elszámolása az admin felületről.
import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  ODDS_API_KEY: 'x', DATABASE_URL: 'postgres://teszt', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'PRIVAT', PUBLIC_CHAT_ID: 'NYILVANOS',
  TMP_ENABLED: '0', PREVIEW_ENABLED: '0', PUBLIC_QUIET_HOURS: '',
});
const { hasScores, formatManualAlert } = await import('../src/settle.js');
const { manualSettleOnce, manualAlertOnce } = await import('../src/index.js');
const { loadConfig } = await import('../src/config.js');

const tip = {
  id: 7, public_no: 331, sport_key: 'icehockey_mestis', home_team: 'Kiekko-Vantaa', away_team: 'TUTO Hockey',
  market: 'h2h', outcome_name: 'TUTO Hockey', point: null, soft_odds: 1.92,
};

test('hasScores: teljes kulcs és előtag', () => {
  const list = loadConfig().noScoresSports;
  assert.equal(hasScores('icehockey_mestis', list), false);
  assert.equal(hasScores('icehockey_liiga', list), false);
  assert.equal(hasScores('tennis_atp_aus_open_singles', list), false);
  assert.equal(hasScores('icehockey_nhl', list), true);
  assert.equal(hasScores('basketball_euroleague', list), true);
  assert.equal(hasScores('soccer_epl', []), true);
});

test('kézi elszámolás: végeredményből nyert / vesztett, elmaradt meccs visszajár', async () => {
  const saved = [], voided = [];
  const db = {
    manualToSettle: async () => [
      { ...tip, manual_home: 2, manual_away: 3, manual_void: false },
      { ...tip, id: 8, manual_home: 4, manual_away: 1, manual_void: false },
      { ...tip, id: 9, manual_home: null, manual_away: null, manual_void: true },
    ],
    saveSettlement: async (id, r) => saved.push({ id, ...r }),
    saveVoid: async (id) => voided.push(id),
  };
  assert.equal(await manualSettleOnce({ db }), 3);
  assert.deepEqual(saved[0], { id: 7, home: 2, away: 3, result: 'nyert', profit: 0.92 });
  assert.equal(saved[1].result, 'vesztett');
  assert.equal(saved[1].profit, -1);
  assert.deepEqual(voided, [9]);
});

test('figyelmeztetés: privát csatornába, egyszer, a kézi oldal linkjével', async () => {
  const sent = [], marked = [];
  const db = {
    publicUnsettledToAlert: async (h) => { assert.equal(h, 3); return [tip, { ...tip, id: 10, public_no: 332, sport_key: 'icehockey_nhl', home_team: 'Boston Bruins', away_team: 'Ottawa Senators' }]; },
    markManualAlerted: async (ids) => marked.push(...ids),
  };
  assert.equal(await manualAlertOnce({ db, notify: async (t) => sent.push(t) }), 2);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Kézi eredmény kell/);
  assert.match(sent[0], /#331 Kiekko-Vantaa – TUTO Hockey \(icehockey_mestis\) – ehhez a ligához nincs automatikus eredmény/);
  assert.match(sent[0], /#332 .* – az eredmény még nem érkezett meg/);
  assert.match(sent[0], /mondomatutit\.hu\/admin\/value-eredmenyek/);
  assert.deepEqual(marked, [7, 10]);

  const none = { publicUnsettledToAlert: async () => [], markManualAlerted: async () => assert.fail('nem kell jelölni') };
  assert.equal(await manualAlertOnce({ db: none, notify: async () => assert.fail('nem kell üzenet') }), 0);
});

test('formatManualAlert: HTML-escape', () => {
  assert.match(formatManualAlert([{ ...tip, home_team: 'A<B' }], { url: 'u' }), /A&lt;B/);
});
