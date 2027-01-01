import pg from 'pg';
import { readFile } from 'node:fs/promises';

export function makeDb(databaseUrl) {
  if (!databaseUrl) throw new Error('DATABASE_URL hiányzik');
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: /localhost|127\.0\.0\.1/.test(databaseUrl) ? false : { rejectUnauthorized: false },
    max: 3,
  });

  return {
    pool,
    async migrate() {
      const sql = await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8');
      await pool.query(sql);
    },

    /** Új jelzés; ha ugyanerre a kimenetelre már volt, nem duplikál. Visszatér: true, ha új. */
    async insertSignal(s) {
      const cols = ['event_id', 'sport_key', 'home_team', 'away_team', 'commence_time', 'market', 'group_key',
        'outcome_name', 'point', 'soft_book', 'soft_odds', 'pin_odds', 'pin_margin', 'fair_prob', 'fair_odds',
        'edge', 'min_odds', 'detected_at', 'notified_odds', 'notified_edge', 'notified_book', 'source'];
      const vals = cols.map((c) => ({ notified_odds: s.soft_odds, notified_edge: s.edge, notified_book: s.soft_book, source: s.source ?? 'oa' }[c] ?? s[c]));
      const ph = cols.map((_, i) => `$${i + 1}`).join(',');
      const r = await pool.query(
        `insert into value_signals (${cols.join(',')}) values (${ph})
         on conflict (event_id, market, group_key, outcome_name, source) do nothing returning id`, vals);
      return r.rowCount > 0 ? Number(r.rows[0].id) : null; // az új jelzés azonosítója (igaz-szerű), vagy null
    },

    /** A még el nem kezdődött jelzéseknél frissíti a "záró" Pinnacle-adatot és a CLV-t. */
    async updateClosing(snap) {
      for (const o of snap.outcomes) {
        await pool.query(
          `update value_signals
              set closing_pin_odds = $5, closing_fair_prob = $6, closing_seen_at = $7,
                  clv = soft_odds * $6 - 1
            where event_id = $1 and market = $2 and group_key = $3 and outcome_name = $4
              and commence_time > $7`,
          [snap.event_id, snap.market, snap.group_key, o.name, o.pin_odds, o.fair_prob, snap.seen_at]);
      }
    },

    /** A már kiküldött jelzés utoljára értesített ára/előnye (a "javult az odds" döntéshez). */
    async getNotified(s) {
      const r = await pool.query(
        `select id, notified_odds, notified_edge, notified_book, improved_count from value_signals
          where event_id = $1 and market = $2 and group_key = $3 and outcome_name = $4 and source = $5`,
        [s.event_id, s.market, s.group_key, s.outcome_name, s.source ?? 'oa']);
      const x = r.rows[0];
      return x && { id: x.id, odds: x.notified_odds == null ? null : Number(x.notified_odds),
        edge: x.notified_edge == null ? null : Number(x.notified_edge), book: x.notified_book, count: x.improved_count };
    },

    /** A következő nyilvános sorszám (1-től). A kizárt jelzések számát sem használjuk újra:
     *  a csatornán egyszer már kiment szám nem ismétlődhet (2026-11-14: kétszer jelent meg a #15). */
    async nextPublicNo() {
      const r = await pool.query(`select coalesce(max(public_no), 0) + 1 as n from value_signals`);
      return Number(r.rows[0].n);
    },

    /** Ment-e már ki nyilvános jelzés erre a meccsre (bármely piacon / kimenetelen)? Ha igen, azt adja vissza. */
    /**
     * Ment-e már nyilvános tipp erre a meccsre. Nem csak az Odds API esemény-azonosítója alapján keres, hanem
     * csapatnevek + kezdési idő (±6 óra) alapján is, mert ugyanaz a meccs más azonosítóval is visszajöhet
     * (pl. átütemezés vagy másik liga-kulcs alatt) – így nem mehet ki ellentétes tipp ugyanarra a meccsre.
     */
    /** Volt-e már (nem kizárt) jelzés ugyanennek a piacnak egy MÁSIK kimenetelére (bármelyik forrásból)? */
    async hasOpposite(s) {
      const r = await pool.query(
        `select 1 from value_signals where event_id = $1 and market = $2 and group_key = $3 and outcome_name <> $4 and not excluded limit 1`,
        [s.event_id, s.market, s.group_key, s.outcome_name]);
      return r.rowCount > 0;
    },

    async publicForEvent(s) {
      const sig = typeof s === 'string' ? { event_id: s } : s;
      const r = await pool.query(
        `select id, public_no, market, group_key, outcome_name from value_signals
          where public_posted_at is not null and not excluded
            and (event_id = $1 or (home_team = $2 and away_team = $3
                 and abs(extract(epoch from (commence_time - $4::timestamptz))) < 6 * 3600))
          order by public_posted_at limit 1`,
        [sig.event_id, sig.home_team ?? null, sig.away_team ?? null, sig.commence_time ?? null]);
      return r.rows[0] ?? null;
    },

    async markPublic(id, stake, no, tmpOdds = null) {
      await pool.query(`update value_signals set public_posted_at = now(), public_stake = $2, public_no = $3, public_tmp_odds = $4 where id = $1`, [id, stake, no, tmpOdds]);
    },

    /** A jelzés nyilvános sorszáma, vagy null, ha nem ment ki nyilvánosan. */
    async isPublic(id) {
      const r = await pool.query(`select public_no, public_posted_at from value_signals where id = $1`, [id]);
      const x = r.rows[0];
      return x?.public_posted_at ? (Number(x.public_no) || true) : null;
    },

    /** A [start, end) között kezdődött, nyilvánosan kiküldött jelzések. */
    /** Tipstrr-tipp mentése (msg_id szerint egyszer). Visszatér: true, ha új. */
    async insertTipstrr(msgId, t, fairProb = null) {
      const r = await pool.query(
        `insert into tipstrr_tips (msg_id, tipster, kind, start_time, venue, selection, bet_type, home, away, league, market, market_text, odds, book, stake, fair_prob, answered_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, case when $3 = 'football' then now() end)
         on conflict (msg_id) do nothing returning id`,
        [msgId, t.tipster, t.kind, t.start, t.venue ?? null, t.selection ?? null, t.betType ?? null, t.home ?? null, t.away ?? null, t.league ?? null,
          t.market ? JSON.stringify(t.market) : null, t.marketText ?? null, t.odds, t.book, t.stake, fairProb]);
      return r.rowCount > 0;
    },

    /** Megválaszolatlan ló-tippek, amelyek futama a megadott időszakban van. */
    async pendingTipstrrHorses(from, to) {
      const r = await pool.query(
        `select * from tipstrr_tips where kind = 'horse' and answered_at is null and start_time > $1 and start_time <= $2 order by start_time`, [from, to]);
      return r.rows;
    },

    async markTipstrrAnswered(id, info) {
      await pool.query(`update tipstrr_tips set answered_at = now(), info = $2 where id = $1`, [id, info ? JSON.stringify(info) : null]);
    },

    /** Lóverseny-ajánlás mentése/frissítése (a legutóbbi lista minimumai maradnak meg). */
    async upsertRacingPick(p) {
      await pool.query(
        `insert into racing_picks (source, venue, start_time, horse, min_win, min_top3, book_odds, tip_odds, tipster)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (source, venue, start_time, horse) do update set min_win = excluded.min_win, min_top3 = excluded.min_top3,
           book_odds = excluded.book_odds, updated_at = now()`,
        [p.source, p.venue, p.start, p.horse, p.minWin ?? null, p.minTop3 ?? null, p.bookOdds ?? null, p.tipOdds ?? null, p.tipster ?? null]);
    },

    /** Elszámolandó lóverseny-ajánlások: a futam már lement (legalább 20 perce), de 3 napnál nem régebbi. */
    async openRacingPicks(now = new Date()) {
      const r = await pool.query(
        `select * from racing_picks where settled_at is null and start_time < $1::timestamptz - interval '20 minutes'
           and start_time > $1::timestamptz - interval '3 days' order by start_time`, [now]);
      return r.rows;
    },

    /** Az eddigi elszámolások törlése (újraszámoláshoz). */
    async resetRacingSettlements() {
      const r = await pool.query(`update racing_picks set position = null, status = null, settled_at = null where settled_at is not null`);
      return r.rowCount;
    },

    async settleRacingPick(id, position, status) {
      await pool.query(`update racing_picks set position = $2, status = $3, settled_at = now() where id = $1`, [id, position, status]);
    },

    /** Összesítő: az elszámolt ajánlások forrásonként, a minimum oddsokon 1 egységes tétekkel. */
    async racingSummary(since = null) {
      const r = await pool.query(
        `select source, count(*)::int n,
                count(*) filter (where status in ('won','placed'))::int top3,
                count(*) filter (where status = 'won')::int won,
                coalesce(sum(case when status in ('won','placed') then min_top3 - 1 else -1 end) filter (where min_top3 is not null), 0)::float top3_profit,
                count(*) filter (where min_top3 is not null)::int top3_n,
                coalesce(sum(case when status = 'won' then min_win - 1 else -1 end) filter (where min_win is not null), 0)::float win_profit,
                count(*) filter (where min_win is not null)::int win_n
           from racing_picks where settled_at is not null and status in ('won','placed','lost')
             and ($1::timestamptz is null or start_time >= $1) group by source order by source`, [since]);
      return r.rows;
    },

    /** A reggeli 90perc-jelöltekhez: a megadott időszakban kezdődő, nem kizárt jelzések. */
    async digestCandidates(from, to) {
      const r = await pool.query(
        `select * from value_signals where not excluded and commence_time >= $1 and commence_time < $2
           order by commence_time, id`, [from, to]);
      return r.rows;
    },

    /** Kapott-e mindenki bónusznapot az adott (budapesti) napért – a weboldal írja (value_extensions). */
    async bonusDay(day) {
      try {
        const r = await pool.query(`select extended from value_extensions where day = $1`, [day]);
        return !!r.rows[0]?.extended;
      } catch { return false; }   // a tábla még nincs létrehozva
    },

    /** A [start, end) között kiküldött nyilvános tippek közül hány kezdődik később (end után). */
    async publicPostedLaterCount(start, end) {
      const r = await pool.query(
        `select count(*)::int as n from value_signals where public_posted_at is not null and not excluded
           and public_posted_at >= $1 and public_posted_at < $2 and commence_time >= $2`, [start, end]);
      return r.rows[0]?.n ?? 0;
    },

    async publicSignalsBetween(start, end) {
      const r = await pool.query(
        `select * from value_signals where public_posted_at is not null and not excluded
           and commence_time >= $1 and commence_time < $2 order by public_no nulls last, commence_time, id`, [start, end]);
      return r.rows;
    },

    /**
     * A nyilvános csatornában közölt tippek összesítője (1 egységes tétekkel).
     * days = null: a csatorna indulása óta az összes (since = az első tipp ideje).
     * Ha days meg van adva és az első tipp ennél régebbi, csak az utolsó `days` napot adja.
     */
    async publicReport(days = null, { until = null } = {}) {
      // until: csak az ennél korábban kezdődött meccsek – a napi poszt összesítője ne tartalmazzon
      // olyan (pl. hajnali NBA-) tippet, ami csak a következő napi posztban szerepel majd
      const base = `from value_signals where public_posted_at is not null and not excluded`
        + (until ? ` and commence_time < '${new Date(until).toISOString()}'` : '');
      const first = await pool.query(`select min(public_posted_at) as t ${base}`);
      const t = first.rows[0]?.t;
      const all = !t || days == null || new Date(t).getTime() > Date.now() - days * 86400e3;
      const r = await pool.query(`
        select count(*)::int as jelzes,
               count(*) filter (where settled_at is not null)::int as elszamolt,
               count(*) filter (where result in ('nyert','fel_nyert'))::int as nyert,
               count(*) filter (where result in ('vesztett','fel_vesztett'))::int as vesztett,
               coalesce(sum(profit),0)::float as profit,
               avg(clv)::float as atlag_clv,
               avg(case when clv is null then null when clv > 0 then 1 else 0 end)::float as pozitiv_clv_arany,
               coalesce(sum(public_stake) filter (where settled_at is not null), 0)::float as tet,
               coalesce(sum(profit * public_stake) filter (where settled_at is not null), 0)::float as profit_tet
          ${base} ${all ? '' : `and public_posted_at > now() - ($1 || ' days')::interval`}`, all ? [] : [days]);
      return { ...r.rows[0], since: all ? t : null, days };
    },

    async upsertPreview(r) {
      await pool.query(
        `insert into match_previews (event_id, sport_key, home_team, away_team, commence_time, data, updated_at)
         values ($1,$2,$3,$4,$5,$6,now())
         on conflict (event_id) do update set data = excluded.data, commence_time = excluded.commence_time, updated_at = now()`,
        [r.event_id, r.sport_key, r.home_team, r.away_team, r.commence_time, JSON.stringify(r.data)]);
    },

    /** A megadott meccsekre már kiküldött (nem kizárt) nyilvános tippek. */
    async publicTipsForEvents(ids) {
      if (!ids?.length) return [];
      const r = await pool.query(
        `select event_id, market, outcome_name, point from value_signals
          where event_id = any($1) and public_posted_at is not null and not excluded`, [ids]);
      return r.rows;
    },

    async previewsBetween(from, to) {
      const r = await pool.query(
        `select * from match_previews where commence_time >= $1 and commence_time < $2 order by commence_time`, [from, to]);
      return r.rows;
    },

    async markImproved(id, s) {
      await pool.query(
        `update value_signals set notified_odds = $2, notified_edge = $3, notified_book = $4,
                improved_count = improved_count + 1 where id = $1`, [id, s.soft_odds, s.edge, s.soft_book]);
    },

    /** Kezdési emlékeztetőre váró jelzések (kezdés elmúlt, legfeljebb windowMin perce). */
    async dueLiveReminders(windowMin = 20) {
      const r = await pool.query(
        `select * from value_signals
          where live_reminded_at is null and commence_time <= now()
            and commence_time > now() - ($1 || ' minutes')::interval
          order by commence_time, id`, [windowMin]);
      return r.rows;
    },

    async markLiveReminded(ids) {
      if (ids.length) await pool.query(`update value_signals set live_reminded_at = now() where id = any($1)`, [ids]);
    },

    /** Sportfolio: kiküldöttnek jelöl. */
    async markSfNotified(msgId) {
      await pool.query(`update sportfolio_signals set notified_at = now() where msg_id = $1`, [msgId]);
    },

    /** Sportfolio: a még nem emlékeztetett, kiküldött jelzések (újraindításkor visszatöltéshez). */
    async sfPendingNotified(windowMin = 20) {
      const r = await pool.query(
        `select * from sportfolio_signals
          where notified_at is not null and live_reminded_at is null
            and start_at > now() - ($1 || ' minutes')::interval
          order by posted_at`, [windowMin]);
      return r.rows;
    },

    async sfMarkReminded(msgIds) {
      if (msgIds.length) await pool.query(`update sportfolio_signals set live_reminded_at = now() where msg_id = any($1)`, [msgIds]);
    },

    async openSportsToSettle() {
      const r = await pool.query(
        `select distinct sport_key from value_signals
          where settled_at is null and commence_time < now() - interval '2 hours'
            and commence_time > now() - interval '3 days'`);
      return r.rows.map((x) => x.sport_key);
    },

    /** Nyilvános tippek, amelyek a [from, to] között kezdődnek, és még nem ment ki róluk emlékeztető. */
    async publicDueReminders(from, to) {
      const r = await pool.query(
        `select * from value_signals where public_posted_at is not null and not excluded and public_reminded_at is null
           and commence_time > $1 and commence_time <= $2 order by commence_time, public_no`, [from, to]);
      return r.rows;
    },

    async markReminded(ids) {
      if (ids.length) await pool.query(`update value_signals set public_reminded_at = now() where id = any($1)`, [ids]);
    },

    /** Elszámolt nyilvános tippek, amelyek eredményét még nem jeleztük (csak a `since` óta elszámoltak – régi sor nem jön elő). */
    async publicNewResults(since) {
      const r = await pool.query(
        `select * from value_signals where public_posted_at is not null and not excluded and public_result_at is null
           and settled_at is not null and settled_at > $1 order by commence_time, public_no`, [since]);
      return r.rows;
    },

    async markResultPosted(ids) {
      if (ids.length) await pool.query(`update value_signals set public_result_at = now() where id = any($1)`, [ids]);
    },

    /** Kézzel megadott eredményű (vagy elmaradtnak jelölt), még el nem számolt jelzések. */
    async manualToSettle() {
      const r = await pool.query(
        `select * from value_signals where settled_at is null
           and ((manual_home is not null and manual_away is not null) or manual_void)`);
      return r.rows;
    },

    async saveVoid(id) {
      await pool.query(`update value_signals set result='visszajár', profit=0, settled_at=now() where id=$1`, [id]);
    },

    /** Nyilvános tippek, amelyek `hours` órája elkezdődtek, még nincsenek elszámolva, és még nem szóltunk róluk. */
    async publicUnsettledToAlert(hours) {
      const r = await pool.query(
        `select * from value_signals where public_posted_at is not null and not excluded and settled_at is null
           and manual_alerted_at is null and not manual_void and manual_home is null
           and commence_time < now() - ($1 || ' hours')::interval order by commence_time, public_no`, [String(hours)]);
      return r.rows;
    },

    async markManualAlerted(ids) {
      if (ids.length) await pool.query(`update value_signals set manual_alerted_at = now() where id = any($1)`, [ids]);
    },

    async unsettledForEvent(eventId) {
      const r = await pool.query(`select * from value_signals where event_id = $1 and settled_at is null`, [eventId]);
      return r.rows;
    },

    async saveSettlement(id, { home, away, result, profit }) {
      await pool.query(
        `update value_signals set home_score=$2, away_score=$3, result=$4, profit=$5, settled_at=now() where id=$1`,
        [id, home, away, result, profit]);
    },

    async report(days = 30) {
      const where = `where detected_at > now() - ($1 || ' days')::interval and not excluded`;
      const overall = await pool.query(`
        select count(*)::int as jelzes,
               count(*) filter (where settled_at is not null)::int as elszamolt,
               count(*) filter (where result in ('nyert','fel_nyert'))::int as nyert,
               count(*) filter (where result in ('vesztett','fel_vesztett'))::int as vesztett,
               coalesce(sum(profit),0)::float as profit,
               avg(edge)::float as atlag_elony,
               avg(clv)::float as atlag_clv,
               avg(case when clv is null then null when clv > 0 then 1 else 0 end)::float as pozitiv_clv_arany
          from value_signals ${where}`, [days]);
      const bySport = await pool.query(`
        select sport_key, count(*)::int as n, coalesce(sum(profit),0)::float as profit,
               avg(clv)::float as atlag_clv
          from value_signals ${where} group by sport_key order by n desc`, [days]);
      const byEdge = await pool.query(`
        select case when edge < 0.04 then '2-4%' when edge < 0.07 then '4-7%' else '7-10%' end as sav,
               count(*)::int as n, coalesce(sum(profit),0)::float as profit, avg(clv)::float as atlag_clv
          from value_signals ${where} group by 1 order by 1`, [days]);
      const byOdds = await pool.query(`
        select case when soft_odds < 1.8 then '1,80 alatt' when soft_odds < 2.5 then '1,80–2,49'
                    when soft_odds < 3.5 then '2,50–3,49' else '3,50 felett' end as sav,
               min(soft_odds)::float as lo,
               count(*)::int as n, count(*) filter (where settled_at is not null)::int as elszamolt,
               coalesce(sum(profit),0)::float as profit, avg(clv)::float as atlag_clv
          from value_signals ${where} group by 1 order by lo`, [days]);
      const byMarket = await pool.query(`
        select case when market = 'h2h' and outcome_name = 'Draw' then 'h2h – döntetlen'
                    when market = 'h2h' then 'h2h – győzelem' else market end as piac,
               count(*)::int as n, count(*) filter (where settled_at is not null)::int as elszamolt,
               coalesce(sum(profit),0)::float as profit, avg(clv)::float as atlag_clv
          from value_signals ${where} group by 1 order by n desc`, [days]);
      const bySource = await pool.query(`
        select case when source = 'tmp' then 'TippmixPro' else 'külföldi irodák' end as forras,
               count(*)::int as n, count(*) filter (where settled_at is not null)::int as elszamolt,
               coalesce(sum(profit),0)::float as profit, avg(clv)::float as atlag_clv
          from value_signals ${where} group by 1 order by n desc`, [days]);
      // A januári papíros próbához: kosár és jégkorong ligánként × piaconként × forrásonként
      const byLeague = await pool.query(`
        select sport_key, market, case when source = 'tmp' then 'TMP' else 'külf.' end as forras,
               count(*)::int as n, count(*) filter (where settled_at is not null)::int as elszamolt,
               coalesce(sum(profit),0)::float as profit, avg(clv)::float as atlag_clv
          from value_signals ${where} and (sport_key like 'icehockey%' or sport_key like 'basketball%')
          group by 1, 2, 3 order by 1, 2, 3`, [days]);
      const last7 = await pool.query(`
        select count(*)::int as n, count(*) filter (where settled_at is not null)::int as elszamolt,
               coalesce(sum(profit),0)::float as profit, avg(clv)::float as atlag_clv,
               avg(case when clv is null then null when clv > 0 then 1 else 0 end)::float as pozitiv_clv_arany
          from value_signals where detected_at > now() - interval '7 days' and not excluded`);
      return { overall: overall.rows[0], bySport: bySport.rows, byEdge: byEdge.rows, byOdds: byOdds.rows, byMarket: byMarket.rows, bySource: bySource.rows, byLeague: byLeague.rows, last7: last7.rows[0] };
    },

    /** Sportfolio-jelzés naplózása (üzenet-ID alapján egyszer). */
    async insertSportfolio({ msgId, sig, a }) {
      await pool.query(
        `insert into sportfolio_signals
           (msg_id, posted_at, sport, league, home, away, period, start_at,
            value_book, value_market, value_odds, ref_book, ref_market, ref_odds,
            to_bet, same_market, threshold, edge, verdict, warnings, category)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         on conflict (msg_id) do nothing`,
        [msgId, sig.postedAt, sig.sport, sig.league, sig.home, sig.away, sig.period, sig.startAt,
          sig.value.book, sig.value.market, sig.value.odds, sig.ref.book, sig.ref.market, sig.ref.odds,
          a.toBet, a.sameMarket, a.threshold, a.edge, a.verdict, a.warnings, a.category ?? null]);
    },

    /** OddsHub-formátumú (Tippmix/TPro Value) jelzés naplózása. */
    async insertOddsHub({ channelId, channel, msgId, sig, a }) {
      await pool.query(
        `insert into oddshub_signals
           (channel_id, msg_id, channel, posted_at, sport, league, home, away, start_at, market, pin_line, alt_line,
            pin_odds, pin_prev, soft_book, soft_line, soft_odds, pick, to_bet, value_odds, fair_odds, threshold, min_odds,
            edge, estimated, their_ev, their_stake, verdict, warnings)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
         on conflict (channel_id, msg_id) do nothing`,
        [channelId, msgId, channel, sig.postedAt, sig.sport, sig.league, sig.home, sig.away, sig.startAt, sig.market.type,
          sig.market.line, sig.market.alt, sig.pin.map((x) => x.odds), sig.pin.map((x) => x.prev), sig.soft.book, sig.soft.line,
          sig.soft.odds, sig.pick, a.toBet, a.softOdds ?? null, a.fairOdds ?? null, a.consThreshold ?? null, a.minOdds ?? null,
          a.edge ?? null, a.estimated ?? false, sig.theirEv, sig.theirStake, a.verdict, a.warnings]);
    },

    async markOhNotified(channelId, msgId) {
      await pool.query(`update oddshub_signals set notified_at = now() where channel_id = $1 and msg_id = $2`, [channelId, msgId]);
    },

    async ohPendingNotified(windowMin = 20) {
      const r = await pool.query(
        `select * from oddshub_signals
          where notified_at is not null and live_reminded_at is null
            and start_at > now() - ($1 || ' minutes')::interval
          order by posted_at`, [windowMin]);
      return r.rows;
    },

    /** keys: ["<channel_id>:<msg_id>", ...] */
    async ohMarkReminded(keys) {
      for (const k of keys) {
        const [ch, id] = k.split(':');
        await pool.query(`update oddshub_signals set live_reminded_at = now() where channel_id = $1 and msg_id = $2`, [ch, id]);
      }
    },

    /** 🔁/↔️ rögzítése a későbbi kiértékeléshez (kind: 'sf' | 'oh'). */
    async setConfirmation(kind, { channelId, msgId }, { confirmedBy, contradictedBy }) {
      if (!confirmedBy && !contradictedBy) return;
      if (kind === 'sf') {
        await pool.query(`update sportfolio_signals set confirmed_by = $2, contradicted_by = $3 where msg_id = $1`,
          [msgId, confirmedBy, contradictedBy]);
      } else {
        await pool.query(`update oddshub_signals set confirmed_by = $3, contradicted_by = $4 where channel_id = $1 and msg_id = $2`,
          [channelId, msgId, confirmedBy, contradictedBy]);
      }
    },

    /** Adatforrás-teszt eredménye */
    async insertProbe(x) {
      await pool.query(
        `insert into probe_results (channel_id, msg_id, provider, sport, league, home, away, start_at, market, line,
           sig_pin_odds, sig_soft_odds, soft_book, found, provider_event, provider_home, provider_away, provider_league,
           bookmakers, pin_odds, pin_match, soft_found, soft_match, soft_changed_at, calls, error, details, raw)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
        [x.channelId, x.msgId, x.provider, x.sig.sport, x.sig.league, x.sig.home, x.sig.away, x.sig.startAt, x.sig.market.type,
          x.sig.market.line, x.sig.pin.map((p) => p.odds), x.a?.softOdds ?? null, x.sig.soft.book, !!x.found, x.event ?? null,
          x.home ?? null, x.away ?? null, x.league ?? null, x.bookmakers ?? null, x.pinOdds?.map(Number) ?? null,
          x.pinMatch ?? null, x.softFound ?? null, x.softMatch ?? null, x.softChangedAt ?? null, x.calls ?? null,
          x.error ?? null, x.details ? JSON.stringify(x.details) : null, x.raw ?? null]);
    },

    async getState(key) {
      const r = await pool.query(`select value from value_bot_state where key = $1`, [key]);
      return r.rows[0]?.value ?? null;
    },

    async setState(key, value) {
      await pool.query(
        `insert into value_bot_state (key, value) values ($1, $2)
         on conflict (key) do update set value = excluded.value, updated_at = now()`, [key, value]);
    },

    end: () => pool.end(),
  };
}
