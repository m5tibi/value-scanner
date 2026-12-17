// A teljes szkennelési kör (tick) futtatása kamu API-val és memóriás adatbázissal – a nyilvános csatornával együtt.
// Azért van, hogy egy hiányzó függvény vagy hibás bekötés (mint a 2026-11-09-i leagueTitles-hiba) teszten bukjon el.
import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  ODDS_API_KEY: 'x', DATABASE_URL: 'postgres://teszt', SPORTS: 'auto', MARKETS: 'totals', SOFT_BOOKS: 'onexbet',
  DAILY_CREDIT_BUDGET: '0', MIN_QUOTA_REMAINING: '0', LOOKAHEAD_HOURS: '24', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'PRIVAT',
  PUBLIC_CHAT_ID: 'NYILVANOS', SETTLE_INTERVAL_MIN: '100000', TMP_ENABLED: '0', PUBLIC_MIN_EDGE: '0.02', PREVIEW_ENABLED: '0', PUBLIC_QUIET_HOURS: '',
});
const { tick } = await import('../src/index.js');
const { makeNotifier } = await import('../src/telegram.js');

function memDb() {
  const state = new Map(), signals = [];
  return {
    signals, state,
    getState: async (k) => state.get(k) ?? null,
    setState: async (k, v) => { state.set(k, String(v)); },
    insertSignal: async (s) => { if (signals.some((x) => x.event_id === s.event_id && x.market === s.market && x.group_key === s.group_key && x.outcome_name === s.outcome_name)) return null; signals.push({ ...s, id: signals.length + 1 }); return signals.length; },
    getNotified: async () => null, markImproved: async () => {}, updateClosing: async () => {},
    hasOpposite: async (s) => signals.some((x) => x.event_id === s.event_id && x.market === s.market && x.group_key === s.group_key && x.outcome_name !== s.outcome_name),
    publicForEvent: async (s) => signals.find((x) => x.public_no && (x.event_id === s.event_id || (x.home_team === s.home_team && x.away_team === s.away_team && Math.abs(Date.parse(x.commence_time) - Date.parse(s.commence_time)) < 6 * 3600e3))) ?? null,
    nextPublicNo: async () => Math.max(0, ...signals.map((x) => x.public_no ?? 0)) + 1,
    markPublic: async (id, stake, no) => { signals[id - 1].public_stake = stake; signals[id - 1].public_no = no; }, isPublic: async () => null,
    openSportsToSettle: async () => [], report: async () => ({ overall: {} }), publicReport: async () => ({}), publicSignalsBetween: async () => [],
  };
}

const start = new Date(Date.now() + 5 * 3600e3).toISOString();
const fresh = new Date(Date.now() - 30e3).toISOString();
const SPORTS = [{ key: 'soccer_sweden_superettan', group: 'Soccer', title: 'Superettan', active: true, has_outrights: false }];
const ev = { id: 'e1', sport_key: 'soccer_sweden_superettan', home_team: 'Örgryte', away_team: 'Brage', commence_time: start, bookmakers: [
  { key: 'pinnacle', last_update: fresh, markets: [{ key: 'totals', last_update: fresh, outcomes: [{ name: 'Over', point: 2.5, price: 2.0 }, { name: 'Under', point: 2.5, price: 1.87 }] }] },
  { key: 'onexbet', last_update: fresh, markets: [{ key: 'totals', last_update: fresh, outcomes: [{ name: 'Over', point: 2.5, price: 2.12 }, { name: 'Under', point: 2.5, price: 1.7 }] }] },
] };
const ev2 = { ...ev, id: 'e2', home_team: 'Öster', away_team: 'Utsikten' };
const api = {
  remaining: 9000, lastCost: 0,
  async getSports() { return SPORTS; },
  // csak a saját ligájában van meccs (a feltérképezésnél 2 összevethető kell, hogy kiválassza)
  async getOdds(sport, { markets }) {
    if (sport !== 'soccer_sweden_superettan') { this.lastCost = 0; return []; }
    this.lastCost = markets.length; return [ev, ev2];
  },
  async getScores() { return []; },
};

test('teljes kör: feltérképezés, jelzés a privát ÉS a nyilvános csatornába, napi diagnosztika', async () => {
  const db = memDb();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' });
  await db.setState('last_report_day', today);       // a napi riportot itt nem teszteljük
  await db.setState('last_public_daily', today);
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{"ok":true}', { status: 200 }); };
  const quiet = { log() {}, sleep: async () => {} };
  const notify = makeNotifier({ token: 't', chatId: 'PRIVAT', fetchImpl, ...quiet });
  const publicNotify = makeNotifier({ token: 't', chatId: 'NYILVANOS', fetchImpl, ...quiet });

  const origLog = console.log; console.log = () => {};
  try { await tick({ api, db, notify, publicNotify }); } finally { console.log = origLog; }

  assert.ok(!sent.some((m) => /Szkennelési hiba/.test(m.text)), 'nem lehet szkennelési hiba: ' + sent.filter((m) => /hiba/i.test(m.text)).map((m) => m.text).join(' / '));
  assert.equal(db.signals.length, 2);
  const pub = sent.find((m) => m.chat_id === 'NYILVANOS');
  assert.ok(pub, 'a nyilvános csatornába ki kell mennie');
  assert.match(pub.text, /Mondom a Tutit! · Value/);
  assert.match(pub.text, /Superettan/);                   // liga-név a feltérképezésből (leagueTitles)
  assert.ok(sent.some((m) => m.chat_id === 'PRIVAT' && /Value \(papír\)/.test(m.text)));
  assert.equal(db.signals[0].public_stake, 0.25);                       // Superettan = alsóbb osztály -> fél tét
  assert.deepEqual(db.signals.map((x) => x.public_no), [1, 2]);             // nyilvános sorszám 1-től
  assert.match(sent.filter((m) => m.chat_id === 'NYILVANOS')[0].text, /· #1\n/);
  const diag = JSON.parse(db.state.get(`diag_${today}`));
  assert.equal(diag.signals, 2);
  assert.equal(diag.byMarket.totals.value, 2);
});

test('nyilvános csatorna: meccsenként egy tipp – a második (más kimenetelű) jelzés nem megy ki', async () => {
  const db = memDb();
  db.signals.push({ id: 1, event_id: 'e1', market: 'h2h', group_key: 'h2h', outcome_name: 'Draw', public_no: 7 });
  const sent = [];
  const notify = async () => true;
  const publicNotify = async (t) => { sent.push(t); return true; };
  await tick({ api, db, notify, publicNotify });
  assert.ok(!sent.some((t) => /Örgryte/.test(t)), 'az e1 meccsre már ment nyilvános tipp, nem mehet újabb');
  assert.ok(sent.some((t) => /Öster/.test(t)), 'a másik meccs (e2) kimehet');
});

test('nyilvános szűrő: 1,50 alatti odds csak privátba megy (pl. Boston @1,30)', async () => {
  const db = memDb();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' });
  await db.setState('last_report_day', today);
  await db.setState('last_public_daily', today);
  const fav = { ...ev, id: 'f1', bookmakers: [
    { key: 'pinnacle', last_update: fresh, markets: [{ key: 'totals', last_update: fresh, outcomes: [{ name: 'Over', point: 2.5, price: 1.24 }, { name: 'Under', point: 2.5, price: 4.6 }] }] },
    { key: 'onexbet', last_update: fresh, markets: [{ key: 'totals', last_update: fresh, outcomes: [{ name: 'Over', point: 2.5, price: 1.33 }, { name: 'Under', point: 2.5, price: 3.5 }] }] },
  ] };
  const api2 = { ...api, async getOdds(sport, { markets }) { if (sport !== 'soccer_sweden_superettan') { this.lastCost = 0; return []; } this.lastCost = markets.length; return [fav, ev2]; } };
  const priv = [], pub = [];
  const origLog = console.log; console.log = () => {};
  try {
    await tick({ api: api2, db, notify: async (t) => { priv.push(t); return true; }, publicNotify: async (t) => { pub.push(t); return true; } });
  } finally { console.log = origLog; }
  assert.equal(priv.filter((t) => /papír/.test(t)).length, 2);   // privátba mindkettő
  assert.equal(pub.length, 1);                                    // nyilvánosba csak a 2,12-es
  assert.match(pub[0], /Odds most: <b>2\.12/);
});

test('gólgazdag liga (A-League): a fő gólvonal is lekérődik, és az alternatív vonalak meccsenként, ritkítva jönnek', async () => {
  const db = memDb();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' });
  await db.setState('last_report_day', today); await db.setState('last_public_daily', today);
  await db.setState('discover_at', new Date().toISOString());
  const au = { ...ev, id: 'au1', sport_key: 'soccer_australia_aleague', home_team: 'Western Sydney Wanderers', away_team: 'Adelaide United' };
  const calls = { markets: null, event: 0 };
  const auApi = {
    remaining: 9000, lastCost: 0,
    async getSports() { return SPORTS; },
    async getOdds(sport, { markets }) {
      if (sport !== 'soccer_australia_aleague') { this.lastCost = 0; return []; }
      calls.markets = markets; this.lastCost = markets.length; return [au];
    },
    async getEventOdds() { calls.event++; this.lastCost = 1; return { id: 'au1', bookmakers: [] }; },
    async getScores() { return []; },
  };
  const notify = async () => true;
  const origLog = console.log; console.log = () => {};
  try {
    await tick({ api: auApi, db, notify, publicNotify: null });
    await tick({ api: auApi, db, notify, publicNotify: null });   // második kör: a meccset még nem kérdezi újra
  } finally { console.log = origLog; }
  assert.ok(calls.markets.includes('totals'), 'a gólgazdag ligában a totals piac is kell');
  assert.equal(calls.event, 1, 'egy meccs alternatív vonalait ALT_TOTALS_EVERY_MIN-en belül csak egyszer kérdezzük');
});

test('nyilvános szűrő: 1,50–5,00 odds; az előny-küszöb alapból 3%', async () => {
  const { loadConfig } = await import('../src/config.js');
  assert.equal(loadConfig({}).publicMinEdge, 0.03);
  const { isPublicWorthy } = await import('../src/index.js');
  const s = (o, e = 0.03) => ({ edge: e, soft_odds: o });
  assert.equal(isPublicWorthy(s(1.5)), true);
  assert.equal(isPublicWorthy(s(3.8)), true);
  assert.equal(isPublicWorthy(s(5.2)), false);
  assert.equal(isPublicWorthy(s(1.4)), false);
  assert.equal(isPublicWorthy(s(2.0, 0.015)), false); // itt a teszt-env 2%-ot állít be
});

test('nyilvános szűrő: 1X2 (h2h) tippnél 4% kell, gólszámnál 3% elég', async () => {
  const { loadConfig } = await import('../src/config.js');
  assert.equal(loadConfig({}).publicMinEdgeH2h, 0.04);
  const { isPublicWorthy } = await import('../src/index.js');
  assert.equal(isPublicWorthy({ market: 'h2h', outcome_name: 'Draw', edge: 0.035, soft_odds: 3.4 }), false);
  assert.equal(isPublicWorthy({ market: 'h2h', outcome_name: 'Draw', edge: 0.041, soft_odds: 3.4 }), true);
  assert.equal(isPublicWorthy({ market: 'totals', edge: 0.035, soft_odds: 2.0 }), true);
});

test('nyilvános szűrő: győzelmi 1X2-tippnél 5% kell; az NBA csak privát', async () => {
  const { loadConfig } = await import('../src/config.js');
  assert.equal(loadConfig({}).publicMinEdgeH2hWin, 0.05);
  assert.deepEqual(loadConfig({}).publicBlockedSports, ['basketball_nba']);
  const { isPublicWorthy } = await import('../src/index.js');
  assert.equal(isPublicWorthy({ market: 'h2h', outcome_name: 'Arsenal', edge: 0.045, soft_odds: 2.0 }), false);
  assert.equal(isPublicWorthy({ market: 'h2h', outcome_name: 'Arsenal', edge: 0.051, soft_odds: 2.0 }), true);
  assert.equal(isPublicWorthy({ sport_key: 'basketball_nba', market: 'totals', outcome_name: 'Over', edge: 0.08, soft_odds: 1.9 }), false);
  assert.equal(isPublicWorthy({ sport_key: 'basketball_euroleague', market: 'h2h', outcome_name: 'Real Madrid', edge: 0.06, soft_odds: 1.9 }), true);
});

test('nyilvános csendes időszak: 00:00–07:00 budapesti idő', async () => {
  const { loadConfig } = await import('../src/config.js');
  assert.equal(loadConfig({}).publicQuietHours, '00:00-07:00');
  const { inPublicQuiet } = await import('../src/index.js');
  const at = (iso) => new Date(iso);
  assert.equal(inPublicQuiet(at('2026-12-16T23:41:00Z'), '00:00-07:00'), true);  // 00:41 Budapest
  assert.equal(inPublicQuiet(at('2026-12-17T05:59:00Z'), '00:00-07:00'), true);  // 06:59
  assert.equal(inPublicQuiet(at('2026-12-17T06:00:00Z'), '00:00-07:00'), false); // 07:00
  assert.equal(inPublicQuiet(at('2026-12-17T21:30:00Z'), '00:00-07:00'), false); // 22:30
  assert.equal(inPublicQuiet(at('2026-12-17T22:30:00Z'), '23:00-07:00'), true);  // 23:30, éjfélen átnyúló
  assert.equal(inPublicQuiet(at('2026-12-17T02:00:00Z'), ''), false);
});
