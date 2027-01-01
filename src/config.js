// Konfiguráció környezeti változókból (.env-et a futtató környezet tölti be, pl. Render, vagy `node --env-file=.env`).

const list = (v, d) => (v ?? d).split(',').map((s) => s.trim()).filter(Boolean);
const num = (v, d) => (v === undefined || v === '' ? d : Number(String(v).split('#')[0].trim()));

export const GOAL_LEAGUES = [
  'soccer_australia_aleague', 'soccer_netherlands_eredivisie', 'soccer_germany_bundesliga', 'soccer_belgium_first_div',
  'soccer_switzerland_superleague', 'soccer_austria_bundesliga', 'soccer_norway_eliteserien', 'soccer_usa_mls',
].join(',');

// Széles lefedés (2026-12-27, Tibi kérésére): a 90perc reggeli jelöltjeihez a feltérképezett ligákon túl ezeket is
// mindig nézzük (alsóbb angol osztályok, a top ligák második vonala, további élvonalak). Meccs nélküli liga lekérése ingyenes;
// a napi kreditkeretet a körforgás osztja el, így több liga = ritkább frissítés ligánként, nem több kredit.
export const WIDE_LEAGUES = [
  'soccer_efl_champ', 'soccer_england_league1', 'soccer_england_league2',
  'soccer_spain_segunda_division', 'soccer_italy_serie_b', 'soccer_germany_bundesliga2', 'soccer_france_ligue_two',
  'soccer_portugal_primeira_liga', 'soccer_spl', 'soccer_denmark_superliga', 'soccer_sweden_allsvenskan',
  'soccer_poland_ekstraklasa', 'soccer_turkey_super_league', 'soccer_greece_super_league',
  'soccer_japan_j_league', 'soccer_korea_kleague1', 'soccer_brazil_campeonato', 'soccer_argentina_primera_division',
].join(',');

export function loadConfig(rawEnv = process.env) {
  // Sor végi "# megjegyzés" levágása (egyes .env-betöltők nem teszik meg).
  const env = Object.fromEntries(Object.entries(rawEnv).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/\s+#.*$/, '').trim() : v]));
  return {
    oddsApiKey: env.ODDS_API_KEY,
    databaseUrl: env.DATABASE_URL,
    telegramToken: env.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: env.TELEGRAM_CHAT_ID || '',

    sports: list(env.SPORTS, 'soccer_epl,soccer_uefa_champs_league,basketball_euroleague'),
    markets: list(env.MARKETS, 'h2h,totals,spreads'),
    // Gólgazdag ligák (pl. ausztrál A-League): mindig a listán vannak, és náluk a gólszám-piacot is nézzük.
    // Az alapértelmezett lista a meccsenkénti gólátlag alapján (kb. 3 gól felett): A-League, Eredivisie, Bundesliga,
    // belga, svájci, osztrák, norvég élvonal, MLS. Meccs nélküli liga lekérdezése ingyenes.
    pinnedSports: list(env.PINNED_SPORTS, GOAL_LEAGUES),
    // Mindig figyelt nagy sorozatok (a meccselőzetes és a tippek miatt); meccs nélküli napon a lekérés ingyenes
    alwaysSports: list(env.ALWAYS_SPORTS, 'soccer_uefa_champs_league,soccer_uefa_europa_league'),
    // Széles lefedés: a feltérképezésen túl mindig figyelt ligák (WIDE_SPORTS=üres kikapcsolja)
    wideSports: list(env.WIDE_SPORTS, WIDE_LEAGUES),
    goalSports: list(env.GOAL_SPORTS, GOAL_LEAGUES),
    // Alternatív gólvonalak (pl. 5,5 felett = "6+ gól"): meccsenként külön lekérdezés (1 kredit / meccs), ritkítva.
    altTotalsSports: list(env.ALT_TOTALS_SPORTS, GOAL_LEAGUES),
    altTotalsMaxEvents: num(env.ALT_TOTALS_MAX_EVENTS, 3),     // körönként legfeljebb ennyi meccs
    altTotalsEveryMin: num(env.ALT_TOTALS_EVERY_MIN, 240),     // egy meccset legfeljebb ennyi percenként kérdezünk újra
    sharpBook: env.SHARP_BOOK || 'pinnacle',
    softBooks: list(env.SOFT_BOOKS, 'onexbet,marathonbet'),
    // Iroda + sportág + piac kizárás "sportág:piac:iroda" formában (pl. 1xBet jégkorong: csak rendes játékidő)
    // 2026-11-30: nem csak az 1xBet – több európai iroda (pl. Kambi: Unibet) jégkorong-gólszáma és -hendikepje is csak rendes
    // játékidőre szól, ezért jégkorongnál a gólszámot és a hendikepet minden irodánál kihagyjuk ('*').
    softExclude: list(env.SOFT_EXCLUDE, 'icehockey:totals:*,icehockey:spreads:*')
      .map((x) => x.split(':')).filter((p) => p.length === 3).map(([sport, market, book]) => ({ sport, market, book })),

    minEdge: num(env.MIN_EDGE, 0.02),
    maxEdge: num(env.MAX_EDGE, 0.10),
    minMinutesToStart: num(env.MIN_MINUTES_TO_START, 10),
    lookaheadHours: num(env.LOOKAHEAD_HOURS, 12),
    maxStalenessSec: num(env.MAX_STALENESS_SEC, 300),
    maxOdds: num(env.MAX_ODDS, 5.0),
    minOdds: num(env.MIN_ODDS, 1.3),
    devigMethod: env.DEVIG_METHOD || 'power',

    scanIntervalMin: num(env.SCAN_INTERVAL_MIN, 5),
    settleIntervalMin: num(env.SETTLE_INTERVAL_MIN, 60),
    // Ligák, amelyekhez az Odds API nem ad eredményt (/scores): ezekre nem kérünk eredményt (kreditet sem),
    // az eredményt az admin felületen kell megadni. Előtaggal is megadható (pl. tennis_).
    noScoresSports: list(env.NO_SCORES_SPORTS, 'icehockey_mestis,icehockey_liiga,icehockey_ahl,icehockey_pwhl,baseball_npb,baseball_kbo,baseball_milb,baseball_ncaa,aussierules_aflw,lacrosse_,tennis_,cricket_,mma_,boxing_'),
    // Ennyi órával a kezdés után szól a privát csatornában, ha egy nyilvános tipp még nincs elszámolva
    manualAlertHours: num(env.MANUAL_ALERT_HOURS, 3),
    adminResultsUrl: env.ADMIN_RESULTS_URL || 'https://mondomatutit.hu/admin/value-eredmenyek',
    minQuotaRemaining: num(env.MIN_QUOTA_REMAINING, 200),
    // Napi kreditkeret (budapesti nap szerint). 0 = nincs korlát; "auto" = a megmaradt havi keretből számolja (src/budget.js).
    // Kizárt ligák (tartósan negatív CLV) – ezeket a szkenner nem nézi, akkor sem, ha a feltérképezés kiválasztja
    blockedSports: list(env.BLOCKED_SPORTS, 'icehockey_liiga,icehockey_sweden_hockey_league,icehockey_sweden_allsvenskan'),
    // TippmixPro-oddsok (foci): a Pinnacle-hez mérve külön forrásként (ingyenes, nem fogyaszt kreditet)
    tmpEnabled: !['0', 'false', 'off'].includes(String(env.TMP_ENABLED ?? '1').trim().toLowerCase()),
    tmpMinEdge: num(env.TMP_MIN_EDGE, num(env.MIN_EDGE, 0.02)),
    tmpMaxMatches: num(env.TMP_MAX_MATCHES, 40),           // körönként legfeljebb ennyi meccs teljes piaca
    dailyCreditAuto: String(env.DAILY_CREDIT_BUDGET ?? '').trim().toLowerCase().startsWith('auto'),
    dailyCreditBudget: String(env.DAILY_CREDIT_BUDGET ?? '').trim().toLowerCase().startsWith('auto') ? 0 : num(env.DAILY_CREDIT_BUDGET, 0),
    creditOtherDaily: num(env.CREDIT_OTHER_DAILY, 175),     // a többi felhasználó (VIP Value Tipster) becsült napi fogyasztása
    dailyCreditMin: num(env.DAILY_CREDIT_MIN, 100),
    dailyCreditMax: num(env.DAILY_CREDIT_MAX, 6000),   // 2027-01: 100K-s csomag – a felső korlát ne fogja vissza az automatikus keretet
    dailyCreditFallback: num(env.DAILY_CREDIT_FALLBACK, 450), // ha még nincs kvótaadat
    weekendCreditWeight: num(env.WEEKEND_CREDIT_WEIGHT, 1.6), // hétvégén ennyiszer több kredit jut egy napra (több meccs)

    // Automatikus ligalista (SPORTS=auto) és körforgás
    tickMinutes: num(env.TICK_MINUTES, 10),             // a cron gyakorisága (a napi keret elosztásához)
    discoverMaxCredits: num(env.DISCOVER_MAX_CREDITS, 150),
    discoverTop: num(env.DISCOVER_TOP, 35),   // 2026-12-27: 25 -> 35 a szélesebb lefedésért
    discoverEveryDays: num(env.DISCOVER_EVERY_DAYS, 7),
    discoverGroups: list(env.DISCOVER_GROUPS, 'Soccer,Basketball,Ice Hockey,Handball,Tennis'),

    // Nyilvános (előfizetői) csatorna – üres PUBLIC_CHAT_ID = kikapcsolva
    publicChatId: env.PUBLIC_CHAT_ID || '',
    publicBotToken: env.PUBLIC_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '',
    // 2026-12-03: 3% – a 2–3%-os tippek CLV-je az utóbbi napokban nulla körüli
    publicMinEdge: num(env.PUBLIC_MIN_EDGE, 0.03),
    // 2026-12-06: a győzelem/döntetlen (1X2, h2h) tippek CLV-je gyengébb (+1,4%), ott szigorúbb a küszöb
    publicMinEdgeH2h: num(env.PUBLIC_MIN_EDGE_H2H, 0.04),         // ennél kisebb előnyt nem küld ki nyilvánosan (0 = mint MIN_EDGE)
    publicQuietHours: env.PUBLIC_QUIET_HOURS ?? '00:00-07:00',    // budapesti idő; ekkor nem megy ki nyilvános tipp (üres = nincs)
    publicMinEdgeH2hWin: num(env.PUBLIC_MIN_EDGE_H2H_WIN, 0.05),   // 1X2 győzelmi tipp (nem döntetlen) nyilvános küszöbe
    publicBlockedSports: list(env.PUBLIC_BLOCKED_SPORTS, 'basketball_nba'), // ezek a ligák csak a privát riportban maradnak
    publicMinOdds: num(env.PUBLIC_MIN_ODDS, 1.5),       // nyilvánosan csak ennél nagyobb odds (nagy esélyes: kevés nyerés, gyorsan eltűnik)
    // 2026-11-29: csak az 1,50–2,49 sáv megbízható (161 tipp, ROI +13%, CLV +2,4%); a 3,50 felett a CLV és az eredmény elválik.
    // 2026-12-03: minden tipp kimegy (1,50–5,00); az 1,50–2,49 sáv ⭐ fő tipp, a többi 🔸 extra tipp kisebb téttel
    publicMaxOdds: num(env.PUBLIC_MAX_ODDS, 5),
    // Kihagyott odds-sáv a nyilvános csatornában ("tól-ig", a felső határ már nem tartozik bele); üres = nincs.
    // 2026-11-27: a 2,50–3,49 sáv CLV-je tartósan nulla körül (31 tipp, −0,4%).
    publicSkipOdds: (String(env.PUBLIC_SKIP_ODDS ?? '').match(/^\s*([\d.]+)\s*-\s*([\d.]+)\s*$/) ?? []).slice(1).map(Number),
    publicStake: {
      unitPct: num(env.PUBLIC_UNIT_PCT, 1),
      kellyFraction: num(env.PUBLIC_KELLY_FRACTION, 0.25),
      maxUnits: num(env.PUBLIC_MAX_UNITS, 1),            // nyilvános tipp legfeljebb ennyi egység (2026-11-14: 3 -> 1)
      lowTierRe: env.PUBLIC_LOW_TIER_RE || undefined,     // alsóbb osztály / kupa: fél tét (alapértelmezés: public.js LOW_TIER_RE)
      // ⭐ fő tipp odds-sávja; ezen kívül 🔸 extra tipp, legfeljebb extraMaxUnits téttel
      core: (String(env.PUBLIC_CORE_ODDS ?? '1.5-2.49').match(/^\s*([\d.]+)\s*-\s*([\d.]+)\s*$/) ?? [null, 1.5, 2.49]).slice(1).map(Number),
      extraMaxUnits: num(env.PUBLIC_EXTRA_MAX_UNITS, 0.25),
    },
    publicDailyAt: env.PUBLIC_DAILY_AT || '06:00',
    // Kezdés előtti emlékeztető: ennyi perccel a kezdés előtt (a 10 perces kör miatt kb. 10 perccel korábban is jöhet); 0 = ki
    publicReminderMin: num(env.PUBLIC_REMINDER_MIN, 30),
    // Meccs utáni eredményjelzés a nyilvános csatornába (az elszámolás után, tippenként egyszer)
    publicResultsEnabled: !['0', 'false', 'off'].includes(String(env.PUBLIC_RESULTS ?? '1').trim().toLowerCase()),
    reportAt: env.REPORT_AT || '06:00',                   // a privát papíros riport és a szkennelési diagnosztika ideje
    // Napi meccselőzetes a nyilvános csatornában (plusz szolgáltatás, nem számít a statisztikába)
    previewEnabled: !['0', 'false', 'off'].includes(String(env.PREVIEW_ENABLED ?? '1').trim().toLowerCase()),
    previewAt: env.PREVIEW_AT || '06:15',
    previewMinMatches: num(env.PREVIEW_MIN_MATCHES, 5),  // ennyi meccs adata kell; ha kevesebb, délig később újrapróbálja
    previewHours: num(env.PREVIEW_HOURS, 21),             // a következő ennyi óra meccsei (reggeltől éjjelig)
    // Reggeli „90perc-jelöltek” a privát csatornába: a VIP-szabályoknak megfelelő, TMP-n vagy DIGEST_BOOKS irodánál elérhető jelzések
    digestEnabled: !['0', 'false', 'off'].includes(String(env.DIGEST_ENABLED ?? '1').trim().toLowerCase()),
    digestAt: env.DIGEST_AT || '05:45',
    digestHours: num(env.DIGEST_HOURS, 24),
    digestBooks: list(env.DIGEST_BOOKS, 'onexbet'),
    digestMaxOdds: num(env.DIGEST_MAX_ODDS, 3.5),
    // Privát lóverseny-lista (OddsRelay each-way, csak ha az ODDSRELAY_API_KEY be van állítva); egy futás 250 token
    racingEnabled: !['0', 'false', 'off'].includes(String(env.RACING_ENABLED ?? '1').trim().toLowerCase()),
    racingAt: list(env.RACING_AT, '10:30,13:30,16:30'),
    racingWindowH: num(env.RACING_WINDOW_H, 8),
    racingMinField: num(env.RACING_MIN_FIELD, 5),         // a Betlabel Top 3 piaca a mezőnytől függetlenül az első hármat fizeti
    racingMaxField: num(env.RACING_MAX_FIELD, 30),
    racingMinExchange: num(env.RACING_MIN_EXCHANGE, 0.5), // a lovak legalább ekkora részénél legyen tőzsdei győztes-ár
    racingMinOdds: num(env.RACING_MIN_ODDS, 2.5),
    racingMaxOdds: num(env.RACING_MAX_ODDS, 20),
    racingMargin: num(env.RACING_MARGIN, 0.05),
    racingBlFilter: !['0', 'false', 'off'].includes(String(env.RACING_BL_FILTER ?? '1').trim().toLowerCase()), // csak a becsült Betlabel-áron is value lovak
    racingBlRatio: num(env.RACING_BL_RATIO, 5.5),           // Betlabel Top 3 = 1 + (győztes − 1) / arány
    racingSettleAt: list(env.RACING_SETTLE_AT, '09:15,22:45'),   // lóverseny-elszámolás (PuntersEdge, 2 kredit/kör)
    racingTipEveryMin: num(env.RACING_TIP_EVERY_MIN, 60),   // Tipstrr-lovaknál legfeljebb ennyi percenként kérünk új adatot

    // Követő értesítések
    improveMinDelta: num(env.IMPROVE_MIN_DELTA, 0.02),   // ennyivel nagyobb előny kell a 🔔-hoz
    improveMax: num(env.IMPROVE_MAX, 2),                // kimenetelenként legfeljebb ennyi 🔔
  };
}
