import { pathToFileURL } from 'node:url';
// Belépési pont.
//   node src/index.js            -> folyamatos futás (szkennelés + elszámolás + napi riport)
//   node src/index.js --once     -> egy szkennelés, majd kilép
//   node src/index.js --settle   -> egy elszámolási kör
//   node src/index.js --report   -> riport a konzolra (és Telegramra)
//   node src/index.js --migrate  -> tábla létrehozása
//   node src/index.js --discover -> liga-feltérképezés (SPORTS=auto esetén hetente magától is lefut)

import { loadConfig } from './config.js';
import { OddsApi } from './oddsApi.js';
import { scanEvents } from './scanner.js';
import { mergeAltTotals } from './markets.js';
import { settleSignal, parseScores, hasScores, formatManualAlert } from './settle.js';
import { makeNotifier, formatSignal, bookName } from './telegram.js';
import { makeDb } from './db.js';
import { isImprovement, improvedHeader } from './alerts.js';
import { discoverOnce, discoveryDue, rotate, pickSports, unionPicks, SEED_PICKS } from './discover.js';
import { planDailyBudget, utcMonth } from './budget.js';
import { formatReport } from './report.js';
import { buildPreview, formatPreview, selectPreview, previewConflict } from './preview.js';
import { makeTmpFeed, TMP_BOOK } from './tippmix/feed.js';
import { formatPublicSignal, formatDailyResults, formatReminder, formatResults, publicStake, yesterdayRange, splitMessage, tmpPriceFor } from './public.js';
import { selectDigest, formatDigest } from './digest.js';
import { runOddsRelayProbe } from './racing/oddsrelayProbe.js';
import { runPuntersEdgeProbe } from './racing/puntersedgeProbe.js';
import { fetchEachWay, selectEwCandidates, formatRacingDigest } from './racing/digest.js';
import { horseMins } from './tipstrr/eval.js';
import { formatHorseMins } from './tipstrr/format.js';
import { fetchResults, parseResults, settleOne, formatSettlement } from './racing/results.js';
import { racesOf } from './racing/puntersedgeProbe.js';

const cfg = loadConfig();
const log = (...a) => console.log(new Date().toISOString(), ...a);

/**
 * Napi kreditkeret: a budapesti nap szerint számolja, mennyi kreditet használt a bot.
 * Az állapot az adatbázisban van, így ütemezett (cron) futásnál is megmarad.
 */
async function loadBudget(db) {
  const today = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Budapest' }).slice(0, 10);
  const day = await db.getState('credits_day');
  const used = day === today ? Number(await db.getState('credits_used')) || 0 : 0;
  let limit = cfg.dailyCreditBudget;
  if (cfg.dailyCreditAuto) {
    // Napváltáskor a tegnapi fogyasztást eltesszük (a többi felhasználó fogyasztásának méréséhez)
    if (day && day !== today) await db.setState('auto_budget_prev_used', String(Number(await db.getState('credits_used')) || 0));
    ({ budget: limit } = await planDailyBudget(db, { today, cfg, log }));
  }
  return {
    today, used, limit,
    canSpend(cost) { return !this.limit || this.used + cost <= this.limit; },
    add(cost) { this.used += cost; },
    async save() { await db.setState('credits_day', this.today); await db.setState('credits_used', String(this.used)); },
  };
}

const FALLBACK_SPORTS = ['soccer_epl', 'soccer_uefa_champs_league', 'basketball_euroleague'];

/** A szkennelendő sportok: SPORTS=auto esetén a feltérképezés eredménye, különben a megadott lista. */
async function resolveSports(db) {
  if (!cfg.sports.includes('auto')) return cfg.sports;
  const extra = cfg.sports.filter((s) => s !== 'auto'); // SPORTS=auto,soccer_epl -> a feltérképezett + ezek
  // A rangsort mindig az elmentett feltérképezésből számolja újra (kredit nélkül), így a szabályok változása azonnal érvényes.
  let auto = [];
  try {
    // Az elmúlt 3 hét feltérképezéseinek uniója (+ az első, még előzmények nélküli feltérképezés választása)
    const hist = JSON.parse((await db.getState('discover_history')) ?? '[]');
    const saved = JSON.parse((await db.getState('discover_result')) ?? 'null');
    if (saved?.results?.length && !hist.some((h) => h.at === saved.at)) hist.push({ at: saved.at, results: saved.results });
    auto = unionPicks([...hist, SEED_PICKS], { top: cfg.discoverTop });
  } catch { /* régi/hibás állapot */ }
  if (!auto.length) auto = ((await db.getState('auto_sports')) ?? '').split(',').filter(Boolean);
  const all = [...new Set([...(cfg.alwaysSports ?? []), ...cfg.pinnedSports, ...(auto.length ? auto : FALLBACK_SPORTS), ...(cfg.wideSports ?? []), ...extra])];
  return all.filter((s) => !cfg.blockedSports.includes(s));
}

const budapestDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' });

/** Napi szkennelési diagnosztika összegzése (value_bot_state: diag_YYYY-MM-DD). */
async function addDiag(db, x) {
  const key = `diag_${budapestDay()}`;
  const d = JSON.parse((await db.getState(key)) ?? 'null') ?? { ticks: 0, skipped: 0, credits: 0, events: 0, compared: 0, positive: 0, signals: 0, byMarket: {}, best: null };
  for (const k of ['ticks', 'skipped', 'credits', 'events', 'compared', 'positive', 'signals']) d[k] += x[k] ?? 0;
  for (const [m, v] of Object.entries(x.byMarket ?? {})) {
    const t = (d.byMarket[m] ??= { compared: 0, positive: 0, value: 0, best: null });
    t.compared += v.compared; t.positive += v.positive; t.value += v.value;
    if (v.best !== null && (t.best === null || v.best > t.best)) t.best = v.best;
  }
  if (x.best && (!d.best || x.best.edge > d.best.edge)) d.best = { edge: x.best.edge, label: x.best.label, book: x.best.book, price: x.best.price };
  await db.setState(key, JSON.stringify(d));
}

/** A tegnapi diagnosztika szövegesen a reggeli riporthoz. */
async function diagText(db) {
  const y = budapestDay(new Date(Date.now() - 86_400_000));
  const d = JSON.parse((await db.getState(`diag_${y}`)) ?? 'null');
  if (!d) return null;
  const p = (x) => `${(x * 100).toFixed(1)}%`;
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const lines = [
    `🔧 <b>Tegnapi szkennelés</b> (${y})`,
    `${d.ticks} kör (${d.skipped} kihagyva a keret miatt) · ${d.credits} kredit`,
    `${d.events} meccs · ${d.compared} összevetés · pozitív előny: ${d.positive} · jelzés: ${d.signals}`,
    ...Object.entries(d.byMarket).map(([m, v]) => `• ${m}: ${v.compared} összevetés, ${v.positive} pozitív, ${v.value} ≥ küszöb, legjobb ${v.best === null ? '–' : p(v.best)}`),
  ];
  if (d.best) lines.push(`Legjobb: ${p(d.best.edge)} – ${esc(d.best.label)} @ ${d.best.book} ${d.best.price}`);
  return lines.join('\n');
}

/** Mehet-e a jelzés a nyilvános csatornába: elég nagy előny és előfizetőnek is értelmes odds-tartomány. */
/** Nyilvános csendes időszak (budapesti idő, pl. "00:00-07:00"): ilyenkor nem megy ki tipp – senki nem tudná megtenni. */
function inPublicQuiet(now = new Date(), spec = cfg.publicQuietHours) {
  const m = String(spec ?? '').match(/^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/);
  if (!m) return false;
  const [h, mi] = now.toLocaleTimeString('en-GB', { timeZone: 'Europe/Budapest', hour12: false }).split(':').map(Number);
  const t = h * 60 + mi, a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

function isPublicWorthy(s) {
  const [skipLo, skipHi] = cfg.publicSkipOdds ?? [];
  const inSkip = skipLo != null && s.soft_odds >= skipLo && s.soft_odds < skipHi;
  if ((cfg.publicBlockedSports ?? []).includes(s.sport_key)) return false;
  const h2hWin = s.market === 'h2h' && s.outcome_name !== 'Draw';
  const minEdge = Math.max(cfg.minEdge, cfg.publicMinEdge,
    s.market === 'h2h' ? (cfg.publicMinEdgeH2h ?? 0) : 0,
    h2hWin ? (cfg.publicMinEdgeH2hWin ?? 0) : 0);
  return s.edge >= minEdge
    && s.soft_odds >= cfg.publicMinOdds && s.soft_odds <= cfg.publicMaxOdds && !inSkip;
}

/** Liga-nevek a feltérképezésből (kulcs -> cím), a nyilvános üzenetekhez. */
async function leagueTitles(db) {
  try {
    const saved = JSON.parse((await db.getState('discover_result')) ?? 'null');
    return Object.fromEntries((saved?.results ?? []).map((r) => [r.key, r.title]));
  } catch { return {}; }
}

/**
 * Egy körre jutó kredit: a napi maradék elosztva a nap hátralévő köreire. A tört részt "gyűjti" (scan_carry),
 * és csak akkor költ, ha összegyűlt legalább egy liga ára – így a keret egyenletesen oszlik el a napon,
 * és este sem fogy el.
 */
async function tickAllowance(db, budget) {
  if (!budget || !budget.limit) return Infinity;
  const remaining = budget.limit - budget.used;
  if (remaining < cfg.markets.length) return 0;
  const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/Budapest', hour12: false }).split(':').map(Number);
  const ticksLeft = Math.max(1, Math.ceil((24 * 60 - (h * 60 + m)) / cfg.tickMinutes));
  const carry = (Number(await db.getState('scan_carry')) || 0) + remaining / ticksLeft;
  return Math.min(carry, remaining);
}

/**
 * Alternatív gólvonalak (pl. 5,5 felett = 6+ gól) a megadott ligák meccseire. Meccsenként 1 kredit, ezért
 * körönként legfeljebb ALT_TOTALS_MAX_EVENTS meccs, és egy meccset legfeljebb ALT_TOTALS_EVERY_MIN percenként.
 */
async function withAltTotals({ api, db, budget, sport, events, books }) {
  let seen = {};
  try { seen = JSON.parse((await db.getState('alt_totals_seen')) ?? '{}'); } catch { /* üres */ }
  const now = Date.now();
  for (const [k, t] of Object.entries(seen)) if (now - t > 2 * 86_400_000) delete seen[k];
  const due = events
    .filter((e) => !seen[e.id] || now - seen[e.id] >= cfg.altTotalsEveryMin * 60_000)
    .sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time))
    .slice(0, cfg.altTotalsMaxEvents);
  let spent = 0;
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const e of due) {
    if (budget && !budget.canSpend(1)) break;
    if (api.remaining !== null && api.remaining < cfg.minQuotaRemaining) break;
    try {
      const alt = await api.getEventOdds(sport, e.id, { bookmakers: books, markets: ['alternate_totals'] });
      byId.set(e.id, mergeAltTotals(byId.get(e.id), alt));
    } catch (err) {
      log(`Alternatív gólvonal hiba (${sport} ${e.id}): ${err.message}`);
    } finally {
      budget?.add(api.lastCost ?? 0);
      spent += api.lastCost ?? 0;
      seen[e.id] = now;
    }
  }
  if (due.length) {
    await db.setState('alt_totals_seen', JSON.stringify(seen));
    log(`Alternatív gólvonalak: ${sport}, ${due.length} meccs, ${spent} kredit.`);
  }
  return { events: events.map((e) => byId.get(e.id) ?? e), spent };
}

async function scanOnce({ api, db, notify, publicNotify, budget, tmpFeed = cfg.tmpEnabled ? makeTmpFeed({ db, log, maxMatches: cfg.tmpMaxMatches }) : null }) {
  try { return await scanLoop({ api, db, notify, publicNotify, budget, tmpFeed }); } finally { tmpFeed?.close(); }
}

async function scanLoop({ api, db, notify, publicNotify, budget, tmpFeed }) {
  const titles = publicNotify ? await leagueTitles(db) : {};
  // Csendes időszakban talált, nyilvánosra érdemes jelzések: reggel kimennek, ha még érvényesek
  let deferred = {};
  try { deferred = JSON.parse((await db.getState?.('public_deferred')) || '{}'); } catch { deferred = {}; }
  for (const [id, at] of Object.entries(deferred)) if (Date.now() - Date.parse(at) > 24 * 3600e3) delete deferred[id];
  const quiet = inPublicQuiet();
  // Az aznapi meccselőzetesben listázott meccsek (24 órán belül): a nyilvános tipp nem mondhat nekik ellent
  let previewListed = null;
  try {
    const pl = JSON.parse((await db.getState?.('preview_listed')) ?? 'null');
    if (pl && Date.now() - Date.parse(pl.at) < 24 * 3600e3) previewListed = pl.listed;
  } catch { /* nincs előzetes */ }
  /** Nyilvános tipp kiküldése (előzetes-ütközés és meccsenként-egy szabály ellenőrzésével). */
  async function postPublic(s, id) {
    if (previewListed && previewConflict(previewListed, s)) {
      log(`Nyilvános tipp kihagyva – ellentmondana a napi előzetesnek: ${s.home_team} – ${s.away_team} ${s.market} ${s.outcome_name} ${s.point ?? ''}`);
      return;
    }
    // Meccsenként legfeljebb EGY nyilvános tipp: egy későbbi (akár ellentétes) kimenetel nem megy ki,
    // így az előfizetők nem fogadhatnak saját maguk ellen (pl. előbb döntetlen, aztán hazai győzelem).
    const already = await db.publicForEvent(s);
    if (already) {
      log(`Nyilvános jelzés kihagyva – erre a meccsre már ment tipp (#${already.public_no}): ${s.home_team} – ${s.away_team} ${s.market} ${s.outcome_name}`);
      return;
    }
    const stake = publicStake(s, cfg.publicStake);
    const no = await db.nextPublicNo();
    if (await publicNotify(formatPublicSignal(s, { id: no, titles, stake: cfg.publicStake }))) await db.markPublic(id, stake, no, s.tmp_odds ?? null);
  }
  const books = [cfg.sharpBook, ...cfg.softBooks].slice(0, 10);
  const allSports = await resolveSports(db);
  // Körforgás: az előző kör után folytatja; a kör kreditkeretéig halad (az üres válasz ingyenes, azt átugorja).
  const pointer = Number(await db.getState('scan_pointer')) || 0;
  const { batch: ordered } = rotate(allSports, pointer, allSports.length);
  const allowance = await tickAllowance(db, budget);
  if (allowance < cfg.markets.length) {
    // Még nem gyűlt össze egy liga ára: ezt a kört kihagyjuk, a keretet viszük tovább.
    await db.setState('scan_carry', String(allowance));
    await addDiag(db, { skipped: 1 }).catch(() => {});
    log(`Kör kihagyva: gyűlik a keret (${allowance.toFixed(2)}/${cfg.markets.length} kredit). Ma: ${budget?.used ?? '?'}/${budget?.limit}.`);
    return;
  }
  let spentThisTick = 0, scanned = 0;
  let newSignals = 0;
  let improved = 0;
  const rejectedTotal = {};
  const st = { events: 0, withSharp: 0, compared: 0, positive: 0, best: null };

  for (const sport of ordered) {
    if (spentThisTick >= allowance) break;
    if (api.remaining !== null && api.remaining < cfg.minQuotaRemaining) {
      log(`Kvóta alacsony (${api.remaining}), szkennelés leállítva.`);
      break;
    }
    if (budget && !budget.canSpend(cfg.markets.length)) {
      log(`Napi kreditkeret elérve (${budget.used}/${budget.limit}), szkennelés holnapig szünetel.`);
      break;
    }
    let events;
    // Gólgazdag ligákban (GOAL_SPORTS) a fő gólvonalat is kérjük.
    const markets = cfg.goalSports.includes(sport) ? [...new Set([...cfg.markets, 'totals'])] : cfg.markets;
    try {
      events = await api.getOdds(sport, { bookmakers: books, markets, lookaheadHours: cfg.lookaheadHours });
    } catch (e) {
      log(`Hiba (${sport}): ${e.message}`);
      continue;
    } finally {
      // Üres válasz ingyenes; a tényleges költséget a válaszfejléc adja meg.
      budget?.add(api.lastCost ?? 0);
      spentThisTick += api.lastCost ?? 0;
      scanned++;
    }
    if (cfg.altTotalsSports.includes(sport) && events?.length) {
      const r = await withAltTotals({ api, db, budget, sport, events, books });
      events = r.events; spentThisTick += r.spent;
    }
    // TippmixPro (foci): a párosított meccsekhez "tippmixpro" irodaként hozzáadjuk az oddsait, és külön is szkenneljük.
    let tmpSignals = [];
    if (tmpFeed && events?.length) {
      try {
        const r = await tmpFeed.enrich(sport, events);
        if (r.paired) {
          events = r.events;
          const t = scanEvents(events, { ...cfg, softBooks: [TMP_BOOK], minEdge: cfg.tmpMinEdge });
          tmpSignals = t.signals.map((s) => ({ ...s, source: 'tmp' }));
          for (const [m, v] of Object.entries(t.stats.byMarket ?? {})) {
            const k = `TippmixPro ${m}`;
            const x = ((st.byMarket ??= {})[k] ??= { compared: 0, positive: 0, value: 0, best: null });
            x.compared += v.compared; x.positive += v.positive; x.value += v.value;
            if (v.best !== null && (x.best === null || v.best > x.best)) x.best = v.best;
          }
          log(`TippmixPro: ${sport} – ${r.paired} meccs párosítva, ${tmpSignals.length} value.`);
        }
      } catch (e) { log(`TippmixPro-hiba (${sport}): ${e.message}`); }
    }
    // Napi meccselőzetes: a foci-meccsek modelladatainak mentése (Pinnacle + TippmixPro) – plusz kredit nélkül
    if (cfg.previewEnabled && /^soccer_/.test(sport)) {
      for (const ev of events ?? []) {
        try { const row = buildPreview(ev, cfg.devigMethod); if (row) await db.upsertPreview(row); } catch (e) { log(`Előzetes-hiba: ${e.message}`); }
      }
    }
    const { signals: oaSignals, sharpSnapshots, rejected, stats } = scanEvents(events, { ...cfg, softBooks: cfg.softBooks.filter((b) => b !== TMP_BOOK) });
    // A TippmixPro-tippek előbb mennek: meccsenként egy nyilvános tipp, és a hazai irodánál is megjátszható az értékesebb.
    // Külföldi jelzésnél a TippmixPro ára ugyanarra a kimenetelre (a nyilvános posztban jelezzük, ha eléri a minimumot)
    for (const sig of oaSignals) sig.tmp_odds = tmpPriceFor(events, sig);
    const signals = [...tmpSignals, ...oaSignals];
    for (const [k, v] of Object.entries(rejected)) rejectedTotal[k] = (rejectedTotal[k] ?? 0) + v;
    for (const k of ['events', 'withSharp', 'compared', 'positive']) st[k] += stats[k];
    for (const [m, v] of Object.entries(stats.byMarket ?? {})) {
      const t = ((st.byMarket ??= {})[m] ??= { compared: 0, positive: 0, value: 0, best: null });
      t.compared += v.compared; t.positive += v.positive; t.value += v.value;
      if (v.best !== null && (t.best === null || v.best > t.best)) t.best = v.best;
    }
    if (stats.best && (!st.best || stats.best.edge > st.best.edge)) st.best = { ...stats.best, sport };

    for (const snap of sharpSnapshots) await db.updateClosing(snap);
    for (const s of signals) {
      // Ugyanannak a piacnak az ellentétes kimenetelére korábban már ment jelzés (más időpontban vagy más forrásból):
      // nem küldünk "mindkét oldalra" tippet – a korábbi marad.
      if (await db.hasOpposite(s)) {
        log(`Kihagyva – ellentétes korábbi jelzés van: ${s.home_team} – ${s.away_team} ${s.market} ${s.outcome_name} (${s.source ?? 'oa'})`);
        continue;
      }
      const newId = await db.insertSignal(s);
      if (newId) {
        newSignals++;
        await notify(formatSignal(s));
        if (publicNotify && isPublicWorthy(s) && quiet) {
          deferred[newId] = new Date().toISOString();
          log(`Nyilvános tipp elhalasztva (csendes időszak): ${s.home_team} – ${s.away_team} ${s.market} ${s.outcome_name}`);
        } else if (publicNotify && isPublicWorthy(s)) await postPublic(s, newId);
        continue;
      }
      // Már kiküldtük: csak akkor szólunk újra, ha jobb az odds ÉS a friss Pinnacle-ből számolt előny is nőtt.
      const prev = await db.getNotified(s);
      if (prev && deferred[prev.id] && !quiet) {
        // Éjjel elhalasztott tipp: most megy ki, ha a friss oddsokkal is eléri a nyilvános küszöböt
        delete deferred[prev.id];
        if (publicNotify && isPublicWorthy(s)) { await postPublic(s, prev.id); continue; }
        log(`Elhalasztott nyilvános tipp elejtve – reggelre nem érte el a küszöböt: ${s.home_team} – ${s.away_team} ${s.market} ${s.outcome_name}`);
      }
      const cur = { odds: s.soft_odds, edge: s.edge, book: s.soft_book, source: s.source };
      if (isImprovement(prev, cur, { minDelta: cfg.improveMinDelta, maxCount: cfg.improveMax })) {
        const nice = (x) => ({ ...x, book: bookName(x.book) });
        await notify(`${improvedHeader(nice(prev), nice(cur))}\n\n${formatSignal(s)}`);
        const pubNo = publicNotify ? await db.isPublic(prev.id) : null;
        if (pubNo) {
          await publicNotify(formatPublicSignal(s, { id: pubNo === true ? null : pubNo, titles, stake: cfg.publicStake, improvedFrom: Number(prev.odds).toFixed(2) }));
        }
        await db.markImproved(prev.id, s);
        improved++;
      }
    }
  }
  await db.setState?.('public_deferred', JSON.stringify(deferred))?.catch?.(() => {});
  await db.setState('scan_pointer', String((pointer + scanned) % Math.max(1, allSports.length)));
  await addDiag(db, { ticks: 1, credits: spentThisTick, events: st.events, compared: st.compared,
    positive: st.positive, signals: newSignals, byMarket: st.byMarket, best: st.best }).catch(() => {});
  // Ha egy körben több liga is fizetős volt, a túlköltést a következő körök "visszafizetik" (negatív carry).
  if (allowance !== Infinity) await db.setState('scan_carry', String(Math.max(-2 * cfg.markets.length, allowance - spentThisTick)));
  const b = budget && budget.limit ? ` Ma: ${budget.used}/${budget.limit}.` : '';
  log(`Kör: ${scanned}/${allSports.length} liga, ${spentThisTick} kredit (keret erre a körre: ${allowance === Infinity ? '∞' : allowance.toFixed(1)}).`);
  log(`Szkennelés kész: ${newSignals} új jelzés, ${improved} javulás. Kvóta maradt: ${api.remaining ?? '?'}.${b} Kiszűrve:`, rejectedTotal);
  if (st.events) {
    const best = st.best
      ? ` Legjobb: ${(st.best.edge * 100).toFixed(1)}% (${st.best.sport}: ${st.best.label} @ ${st.best.book} ${st.best.price}, fair ${st.best.fair_odds.toFixed(2)})`
      : '';
    log(`Vizsgálva: ${st.events} meccs (Pinnacle-lel: ${st.withSharp}), ${st.compared} összevetés, ebből pozitív előny: ${st.positive}.${best}`);
  }
}

async function settleOnce({ api, db, budget }) {
  // Az eredmény nélküli ligákra (pl. Mestis) nem kérünk eredményt: ott a kézi megadás számít (manualSettleOnce)
  const sports = (await db.openSportsToSettle()).filter((s) => hasScores(s, cfg.noScoresSports));
  let settled = 0;
  for (const sport of sports) {
    // Az elszámolás fontosabb a szkennelésnél, ezért a keretet itt csak figyelmeztetésként kezeljük.
    let games;
    try { games = await api.getScores(sport, 3); } catch (e) { log(`Eredmény-hiba (${sport}): ${e.message}`); continue; }
    finally { budget?.add(api.lastCost ?? 0); }
    for (const g of games) {
      const sc = parseScores(g);
      if (!sc) continue;
      for (const sig of await db.unsettledForEvent(g.id)) {
        const r = settleSignal(sig, sc.home, sc.away);
        await db.saveSettlement(sig.id, { ...sc, ...r });
        settled++;
      }
    }
  }
  log(`Elszámolás kész: ${settled} jelzés.`);
}


/** Kézzel megadott eredmények (admin felület) elszámolása – minden körben, mert csak egy adatbázis-lekérdezés. */
async function manualSettleOnce({ db }) {
  let n = 0;
  for (const sig of await db.manualToSettle()) {
    if (sig.manual_void) {
      await db.saveVoid(sig.id);
    } else {
      const home = Number(sig.manual_home), away = Number(sig.manual_away);
      await db.saveSettlement(sig.id, { home, away, ...settleSignal(sig, home, away) });
    }
    n++;
  }
  if (n) log(`Kézi elszámolás: ${n} jelzés.`);
  return n;
}

/** Privát jelzés, ha egy nyilvános tipp a kezdés után MANUAL_ALERT_HOURS órával sincs elszámolva (tippenként egyszer). */
async function manualAlertOnce({ db, notify }) {
  const rows = await db.publicUnsettledToAlert(cfg.manualAlertHours);
  if (!rows.length) return 0;
  for (const part of splitMessage(formatManualAlert(rows, { url: cfg.adminResultsUrl, noScores: cfg.noScoresSports }))) await notify(part);
  await db.markManualAlerted(rows.map((r) => r.id));
  log(`Kézi eredmény kell: ${rows.length} tipp.`);
  return rows.length;
}

async function reportOnce({ db, notify }, days = 30) {
  const lines = formatReport(await db.report(days), days).split('\n');
  await notify(lines.join('\n'));

  // Tegnapi szkennelési diagnosztika
  const dt = await diagText(db).catch(() => null);
  if (dt) await notify(dt);

  // Adatforrás-teszt: csak PROBE=1 esetén (a teszt lezárult, alapból nem küldjük)
  if (process.env.PROBE === '1') try {
    const { rows } = await db.pool.query(`select * from probe_results order by created_at`);
    if (rows.length) {
      const { probeSummary, probeTelegram } = await import('./probe/report.js');
      await notify(probeTelegram(probeSummary(rows)));
    }
  } catch (e) {
    if (!/probe_results/.test(e.message)) log('Probe-riport hiba:', e.message);
  }
}

/** Egy kör: mindig szkennel; elszámol, ha letelt SETTLE_INTERVAL_MIN; riportot küld naponta egyszer REPORT_AT (06:00) után. */
/** Napi eredményposzt a nyilvános csatornába (az előző budapesti nap kiküldött tippjei). */
async function publicDailyOnce({ db, publicNotify }) {
  const { start, end, label } = yesterdayRange();
  const rows = await db.publicSignalsBetween(start, end);
  const stats = await db.publicReport(null, { until: end }); // a csatorna indulása óta – az előfizetők a teljes mérleget lássák
  const bonusDay = db.bonusDay ? await db.bonusDay(start.toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' })) : false;
  const postedLater = !rows.length && db.publicPostedLaterCount ? await db.publicPostedLaterCount(start, end).catch(() => 0) : 0;
  for (const part of splitMessage(formatDailyResults(rows, stats, { dayLabel: label, core: cfg.publicStake.core, bonusDay, postedLater }))) await publicNotify(part);
  log(rows.length ? `Nyilvános napi poszt elküldve (${rows.length} tipp).` : 'Nyilvános napi poszt: tegnap nem volt kiküldött tipp – rövid jelzés és összesítő elküldve.');
}

async function previewOnce({ db, publicNotify, force = false }) {
  const now = new Date();
  const rows = (await db.previewsBetween(now, new Date(now.getTime() + cfg.previewHours * 3600e3)))
    .map((r) => ({ ...r, data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data }));
  // Kevés adat (pl. első nap): délig várunk, amíg a szkenner több ligát végignéz – utána ami van
  const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Europe/Budapest', hour: '2-digit', hour12: false }));
  if (!force && rows.length < cfg.previewMinMatches && hour < 12) {
    log(`Meccselőzetes: még csak ${rows.length} meccs adata van, később újrapróbálja.`);
    return false;
  }
  const label = now.toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' }).replace(/\.$/, '');
  // A már kiküldött nyilvános tippekkel ellentétes meccs nem kerül az adott rovatba
  const tipsByEvent = {};
  for (const t of await db.publicTipsForEvents(rows.map((r) => r.event_id))) (tipsByEvent[t.event_id] ??= []).push(t);
  const selection = selectPreview(rows, { tipsByEvent });
  const text = formatPreview(rows, { dayLabel: label, titles: await leagueTitles(db), selection });
  if (!text) { log('Meccselőzetes: nincs a küszöböt elérő meccs.'); return true; }
  // Elmentjük, mit listáztunk: az aznapi későbbi nyilvános tippek ennek nem mondhatnak ellent
  await db.setState('preview_listed', JSON.stringify({ at: now.toISOString(), listed: selection.listed }));
  for (const part of splitMessage(text)) await publicNotify(part);
  log(`Meccselőzetes elküldve (${rows.length} meccsből).`);
  return true;
}

/** Reggeli 90perc-jelöltek a privát csatornába (a hajnali szűrő mellé). */
async function digestOnce({ db, notify, now = new Date() }) {
  const rows = await db.digestCandidates(now, new Date(now.getTime() + cfg.digestHours * 3600e3));
  const list = selectDigest(rows, { books: cfg.digestBooks, maxOdds: cfg.digestMaxOdds });
  const label = now.toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' }).replace(/\.$/, '');
  for (const part of splitMessage(formatDigest(list, { dayLabel: label, titles: await leagueTitles(db) }))) await notify(part);
  log(`90perc-jelöltek elküldve: ${list.length} jelölt (${rows.length} jelzésből).`);
}

/** Kezdés előtti emlékeztető: a következő PUBLIC_REMINDER_MIN percben kezdődő nyilvános tippek, egyszer.
 *  Az épp most (az emlékeztető ablakán belül) kiküldött tippről nem szól külön – az még friss. */
async function remindersOnce({ db, publicNotify, now = new Date() }) {
  const due = await db.publicDueReminders(now, new Date(now.getTime() + cfg.publicReminderMin * 60e3));
  if (!due.length) return 0;
  const fresh = now.getTime() - cfg.publicReminderMin * 60e3;
  const send = due.filter((r) => new Date(r.public_posted_at).getTime() < fresh);
  if (send.length) for (const part of splitMessage(formatReminder(send, { now }))) await publicNotify(part);
  await db.markReminded(due.map((r) => r.id));
  if (send.length) log(`Kezdés előtti emlékeztető: ${send.length} tipp.`);
  return send.length;
}

/** Meccs utáni eredményjelzés: az elszámolt, még nem jelzett nyilvános tippek (csak az utolsó 3 órában elszámoltak). */
async function resultsOnce({ db, publicNotify, now = new Date() }) {
  const rows = await db.publicNewResults(new Date(now.getTime() - 3 * 3600e3));
  if (!rows.length) return 0;
  for (const part of splitMessage(formatResults(rows))) await publicNotify(part);
  await db.markResultPosted(rows.map((r) => r.id));
  log(`Eredményjelzés: ${rows.length} tipp.`);
  return rows.length;
}

async function tick({ api, db, notify, publicNotify }) {
  const budget = await loadBudget(db);
  if (cfg.sports.includes('auto') && (await discoveryDue(db, cfg.discoverEveryDays))) {
    const left = budget.limit ? budget.limit - budget.used : cfg.discoverMaxCredits;
    if (left >= 20) {
      await discoverOnce({ api, db, cfg, log, notify, budget, maxCredits: Math.min(cfg.discoverMaxCredits, left), groups: cfg.discoverGroups, top: cfg.discoverTop })
        .catch((e) => log('Feltérképezési hiba:', e.message));
      await budget.save();
    }
  }
  await scanOnce({ api, db, notify, publicNotify, budget }).catch(async (e) => {
    log('Szkennelési hiba:', e.message);
    const last = Number(await db.getState('last_scan_error_alert')) || 0;
    if (Date.now() - last > 6 * 3600e3) {
      await notify(`⚠️ <b>Szkennelési hiba</b>: ${String(e.message).replace(/[&<>]/g, '')}\nA szkenner ilyenkor nem keres jelzést – szólj, és megnézzük.`);
      await db.setState('last_scan_error_alert', String(Date.now()));
    }
  });

  const lastSettle = Number(await db.getState('last_settle_ms')) || 0;
  if (Date.now() - lastSettle > cfg.settleIntervalMin * 60e3) {
    await settleOnce({ api, db, budget }).catch((e) => log('Elszámolási hiba:', e.message));
    await db.setState('last_settle_ms', String(Date.now()));
  }
  await budget.save();
  if (db.manualToSettle) {
    await manualSettleOnce({ db }).catch((e) => log('Kézi elszámolási hiba:', e.message));
    await manualAlertOnce({ db, notify }).catch((e) => log('Kézi-eredmény jelzés hiba:', e.message));
  }
  if (publicNotify && cfg.publicResultsEnabled && db.publicNewResults) {
    await resultsOnce({ db, publicNotify }).catch((e) => log('Eredményjelzés hiba:', e.message));
  }
  if (publicNotify && cfg.publicReminderMin > 0 && db.publicDueReminders) {
    await remindersOnce({ db, publicNotify }).catch((e) => log('Emlékeztető hiba:', e.message));
  }
  if (api.remaining != null) { // az automatikus kerethez
    await db.setState('quota_remaining', String(api.remaining));
    await db.setState('quota_remaining_month', utcMonth());
  }

  const [day, time] = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Budapest' }).split(' ');
  if (time >= `${cfg.reportAt}:00` && (await db.getState('last_report_day')) !== day) {
    await reportOnce({ db, notify }).catch((e) => log('Riport-hiba:', e.message));
    await db.setState('last_report_day', day);
  }
  // Egyszeri OddsRelay-próba (lóverseny), ha a kulcs be van állítva
  if (process.env.ODDSRELAY_API_KEY && (await db.getState('oddsrelay_probe_v1')) !== 'done') {
    await db.setState('oddsrelay_probe_v1', 'done');
    await runOddsRelayProbe({ key: process.env.ODDSRELAY_API_KEY, notify }).catch((e) => log('OddsRelay-próba hiba:', e.message));
  }
  if (process.env.PUNTERSEDGE_API_KEY && (await db.getState('puntersedge_probe_v1')) !== 'done') {
    await db.setState('puntersedge_probe_v1', 'done');
    await runPuntersEdgeProbe({ key: process.env.PUNTERSEDGE_API_KEY, notify }).catch((e) => log('PuntersEdge-próba hiba:', e.message));
  }
  // Privát lóverseny-lista (each way-jelöltek) a megadott időpontokban, és a Tipstrr-lovak minimumai a futam előtt
  if (process.env.ODDSRELAY_API_KEY && cfg.racingEnabled) {
    const slot = [...cfg.racingAt].reverse().find((t) => time >= `${t}:00`);
    // Egyszeri azonnali futás a szűrők módosítása után (2026-12-12: 5–30 futó, 8 órás ablak)
    const forceNow = (await db.getState('racing_filters_v4')) !== 'done';
    if (forceNow) await db.setState('racing_filters_v4', 'done');
    const slotDue = forceNow || (!!slot && (await db.getState(`last_racing_${slot}`)) !== day);
    const nowMs = Date.now();
    const pending = db.pendingTipstrrHorses
      ? await db.pendingTipstrrHorses(new Date(nowMs), new Date(nowMs + cfg.racingWindowH * 3600e3)).catch(() => []) : [];
    const lastFetch = Number(await db.getState('last_racing_fetch_ms')) || 0;
    const tipDue = pending.length > 0 && nowMs - lastFetch >= cfg.racingTipEveryMin * 60e3;
    if (slotDue || tipDue) {
      if (slotDue && slot) await db.setState(`last_racing_${slot}`, day);
      await db.setState('last_racing_fetch_ms', String(nowMs));
      try {
        const { events, remaining } = await fetchEachWay(process.env.ODDSRELAY_API_KEY);
        if (slotDue) {
          const races = selectEwCandidates(events, { windowH: cfg.racingWindowH, minOdds: cfg.racingMinOdds, maxOdds: cfg.racingMaxOdds, margin: cfg.racingMargin, minField: cfg.racingMinField, maxField: cfg.racingMaxField, minExchange: cfg.racingMinExchange, blFilter: cfg.racingBlFilter, blRatio: cfg.racingBlRatio });
          const label = new Date().toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' }).replace(/\.$/, '');
          for (const part of splitMessage(formatRacingDigest(races, { label, blFilter: cfg.racingBlFilter }))) await notify(part);
          for (const r of races) for (const p of r.picks) {
            await db.upsertRacingPick?.({ source: 'lista', venue: r.venue, start: r.time, horse: p.name, minWin: p.minWin, minTop3: p.minTop3, bookOdds: p.best ? Number(p.best.price) : null })
              .catch((e) => log('Lóverseny-ajánlás mentése:', e.message));
          }
          log(`Lóverseny-lista elküldve: ${races.length} futam (${events.length} eseményből), maradék token: ${remaining ?? '?'}.`);
        }
        const items = [];
        for (const row of pending) {
          const tip = { tipster: row.tipster, venue: row.venue, start: row.start_time, selection: row.selection, betType: row.bet_type, odds: row.odds == null ? null : Number(row.odds) };
          const res = horseMins(tip, events, cfg.racingMargin);
          const final = res?.runner || new Date(row.start_time).getTime() - nowMs < 60 * 60e3;
          if (!final) continue;
          items.push({ tip, res });
          await db.upsertRacingPick?.({ source: 'tipstrr', venue: tip.venue, start: tip.start, horse: tip.selection, minWin: res?.runner ? res.minWin : null,
            minTop3: res?.runner ? res.minTop3 : null, tipOdds: tip.odds, tipster: tip.tipster }).catch((e) => log('Tipstrr-ló mentése:', e.message));
          await db.markTipstrrAnswered(row.id, res?.runner ? { minWin: res.minWin, minTop3: res.minTop3 } : { notFound: true });
        }
        if (items.length) for (const part of splitMessage(formatHorseMins(items))) await notify(part);
      } catch (e) { log('Lóverseny-lista hiba:', e.message); }
    }
  }
  // Lóverseny-elszámolás (PuntersEdge eredmények): este és másnap reggel
  if (process.env.PUNTERSEDGE_API_KEY && db.openRacingPicks) {
    const sslot = [...cfg.racingSettleAt].reverse().find((t) => time >= `${t}:00`);
    // Egyszeri azonnali újrafuttatás a 2026-12-13-i SQL-javítás után
    // 2026-12-13: a helyezettek listája helyett a teljes sorrend kell → az eddigi elszámolások újraszámolása
    const forceSettle = (await db.getState('racing_settle_fix_v2')) !== 'done';
    if (forceSettle) {
      await db.setState('racing_settle_fix_v2', 'done');
      const n = await db.resetRacingSettlements?.().catch(() => 0);
      log(`Lóverseny-elszámolás újraszámolása: ${n ?? 0} ajánlás visszaállítva.`);
    }
    if (forceSettle || (sslot && (await db.getState(`last_racing_settle_${sslot}`)) !== day)) {
      if (sslot) await db.setState(`last_racing_settle_${sslot}`, day);
      const clean = (x) => String(x ?? '').replace(/[&<>]/g, '');
      try {
        const open = await db.openRacingPicks(new Date());
        if (!open.length) {
          await notify('🏁 <b>Lóverseny-elszámolás</b>\nNincs elszámolandó ajánlás (a lista lovai nem kerültek mentésre, vagy már mind el van számolva).');
        } else {
          const body = await fetchResults(process.env.PUNTERSEDGE_API_KEY);
          const races = parseResults(body);
          const raw = racesOf(body);
          const settled = [];
          for (const row of open) {
            const res = settleOne(row, races);
            if (!res) continue;
            await db.settleRacingPick(row.id, res.position, res.status);
            settled.push({ row, res });
          }
          if (settled.length) {
            const label = new Date().toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' }).replace(/\.$/, '');
            const text = formatSettlement({ label, settled, open: open.length - settled.length, totals: await db.racingSummary() });
            for (const part of splitMessage(text)) await notify(part);
          } else {
            // Diagnosztika: miért nem párosodott semmi (az eredmény formátuma vagy a pálya/idő eltérése)
            const first = raw[0] ?? body;
            const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).join(', ') : String(o).slice(0, 200));
            const arrKey = first && typeof first === 'object' ? Object.keys(first).find((k) => Array.isArray(first[k]) && first[k].length) : null;
            const sample = races.slice(0, 6).map((r) => `${clean(r.venue)} ${r.start ? new Date(r.start).toISOString().slice(5, 16) : '?'}${r.final ? '' : ' (nem végleges)'}`).join(' · ');
            const picks = [...new Set(open.map((r) => `${clean(r.venue)} ${new Date(r.start_time).toISOString().slice(5, 16)}`))].slice(0, 6).join(' · ');
            await notify(['🔧 <b>Lóverseny-elszámolás: nem sikerült párosítani</b>',
              `Elszámolandó: ${open.length} ló · eredmény a válaszban: ${raw.length} futam, ebből felismerve ${races.length}`,
              `Futam mezői: ${clean(keys(first))}`, arrKey ? `${clean(arrKey)}[0] mezői: ${clean(keys(first[arrKey][0]))}` : '',
              `Eredmények (UTC): ${sample || '–'}`, `Ajánlások (UTC): ${picks}`].filter(Boolean).join('\n'));
          }
          log(`Lóverseny-elszámolás: ${settled.length}/${open.length} ajánlás (${races.length} futam eredménye).`);
        }
      } catch (e) {
        log('Lóverseny-elszámolás hiba:', e.message);
        await notify(`🔧 <b>Lóverseny-elszámolás hiba</b>\n${clean(e.message)}`).catch(() => {});
      }
    }
  }
  if (cfg.digestEnabled && db.digestCandidates && time >= `${cfg.digestAt}:00` && (await db.getState('last_digest_day')) !== day) {
    await digestOnce({ db, notify }).catch((e) => log('90perc-jelöltek hiba:', e.message));
    await db.setState('last_digest_day', day);
  }
  if (publicNotify && time >= `${cfg.publicDailyAt}:00` && (await db.getState('last_public_daily')) !== day) {
    // Előtte elszámolunk, hogy a tegnapi meccsek eredménye biztosan meglegyen.
    await settleOnce({ api, db, budget }).catch((e) => log('Elszámolási hiba:', e.message));
    await budget.save();
    await publicDailyOnce({ db, publicNotify }).catch((e) => log('Nyilvános napi poszt hiba:', e.message));
    await db.setState('last_public_daily', day);
  }
  if (publicNotify && cfg.previewEnabled && time >= `${cfg.previewAt}:00` && (await db.getState('last_preview_day')) !== day) {
    const done = await previewOnce({ db, publicNotify }).catch((e) => { log('Meccselőzetes-hiba:', e.message); return true; });
    if (done !== false) await db.setState('last_preview_day', day);
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const db = makeDb(cfg.databaseUrl);
  // Biztonsági zár: ha a privát és a nyilvános csatorna ugyanaz, a privát üzenetek (papír-jelzés, riportok)
  // NEM mennek ki oda, csak a naplóba – így előfizetők elé nem kerülhet belső tartalom.
  const sameChat = cfg.publicChatId && String(cfg.publicChatId) === String(cfg.telegramChatId);
  if (sameChat) log('⚠️ TELEGRAM_CHAT_ID = PUBLIC_CHAT_ID: a privát üzenetek csak a naplóba kerülnek. Adj meg külön privát csatornát (pl. a saját Telegram-azonosítódat).');
  const notify = makeNotifier({ token: cfg.telegramToken, chatId: sameChat ? '' : cfg.telegramChatId, log });
  // Nyilvános (előfizetői) csatorna: csak ha meg van adva a PUBLIC_CHAT_ID
  const publicNotify = cfg.publicChatId ? makeNotifier({ token: cfg.publicBotToken, chatId: cfg.publicChatId, log }) : null;

  try {
    if (args.has('--migrate')) { await db.migrate(); log('Tábla kész.'); return; }
    if (args.has('--report')) { await reportOnce({ db, notify }); return; }

    const api = new OddsApi({ apiKey: cfg.oddsApiKey });
    await db.migrate();
    if (args.has('--once')) { await scanOnce({ api, db, notify }); return; }
    if (args.has('--settle')) { await settleOnce({ api, db }); return; }
    if (args.has('--discover')) {
      const budget = await loadBudget(db);
      await discoverOnce({ api, db, cfg, log, notify, budget, maxCredits: cfg.discoverMaxCredits, groups: cfg.discoverGroups, top: cfg.discoverTop });
      await budget.save();
      return;
    }

    // --tick: egy teljes kör (szkennelés + esedékes elszámolás + esedékes riport), majd kilép.
    // Ütemezőhöz (Render Cron Job, GitHub Actions) való; az állapotot az adatbázis tárolja.
    if (args.has('--tick')) { await tick({ api, db, notify, publicNotify }); return; }
    if (args.has('--public-daily')) { if (publicNotify) await publicDailyOnce({ db, publicNotify }); return; }

    // Folyamatos futás (Render Background Worker)
    log(`Indulás: ${cfg.sports.includes('auto') ? 'automatikus ligalista' : `${cfg.sports.length} sport`}, piacok: ${cfg.markets.join(',')}, ${cfg.scanIntervalMin} percenként.`);
    for (;;) {
      await tick({ api, db, notify, publicNotify }).catch((e) => log('Hiba a körben:', e.message));
      await new Promise((r) => setTimeout(r, cfg.scanIntervalMin * 60e3));
    }
  } finally {
    await db.end().catch(() => {});
  }
}

// Közvetlen futtatáskor indul; tesztből importálva csak a függvényeket adja.
export { tick, scanOnce, isPublicWorthy, inPublicQuiet, remindersOnce, resultsOnce, manualSettleOnce, manualAlertOnce };
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
