// Nyilvános (előfizetői) csatorna: „Mondom a Tutit! · Value” – a szkenner jelzései előfizetőknek szánt formában,
// és napi eredményposzt. Irodát nem nevez meg; a tétet egységben adja (negyed-Kelly), az eredményt 1 egységes tétekkel számolja.

import { describeSelection } from './markets.js';
import { huName } from './names.js';
import { sportHu, untilHu } from './format.js';
import { stakeUnits } from './sportfolio/analyze.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const u = (x) => String(x).replace('.', ',');
const pct = (x, sign = false) => (x === null || x === undefined ? '–' : `${sign && x > 0 ? '+' : ''}${(x * 100).toFixed(1).replace('.', ',')}%`);

const BRAND = 'Mondom a Tutit! · Value';
const EMOJI = { soccer: '⚽', basketball: '🏀', icehockey: '🏒', handball: '🤾', tennis: '🎾', americanfootball: '🏈', baseball: '⚾' };
export const sportEmoji = (key) => EMOJI[String(key ?? '').split('_')[0]] ?? '🎯';

/** Liga neve: a feltérképezésből (pl. "Superettan"), különben a kulcsból ("soccer_sweden_superettan" -> "Sweden Superettan"). */
export function leagueName(key, titles = {}) {
  if (titles[key]) return titles[key];
  return String(key ?? '').split('_').slice(1).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || key;
}

/** Alsóbb osztályú / kupás liga: itt a Pinnacle is kis limittel, pontatlanabbul áraz, a "fair" kevésbé megbízható. */
export const LOW_TIER_RE = /cup|coupe|pokal|copa|taca|beker|trophy|serie_b|league_one|league_two|national_league|superettan|segunda|liga3|_3_liga|division_2|2_bundesliga|primera_b|championship_2/i;
export const isLowTier = (sportKey, re = LOW_TIER_RE) => (re instanceof RegExp ? re : new RegExp(re, 'i')).test(String(sportKey ?? ''));

/**
 * Javasolt tét egységben: negyed-Kelly a fair esély és a jelzett odds alapján, legalább 0,25 egység,
 * legfeljebb maxUnits. Alsóbb osztályú / kupás meccsen a fele (negyed egységre lefelé kerekítve).
 */
export function publicStake(s, { kellyFraction = 0.25, maxUnits = 3, unitPct = 1, lowTierRe = LOW_TIER_RE, core, extraMaxUnits = 0.25 } = {}) {
  const p = Number(s.fair_prob) || 1 / Number(s.fair_odds);
  let units = stakeUnits(p, Number(s.soft_odds), { kellyFraction, maxUnits, unitPct });
  if (lowTierRe && isLowTier(s.sport_key, lowTierRe)) units = Math.floor(units / 2 / 0.25) * 0.25;
  if (core && publicTier(s, core) === 'extra') units = Math.min(units, extraMaxUnits);
  return Math.min(maxUnits, Math.max(0.25, units));
}

/** ⭐ fő tipp (a megbízható odds-sávban) vagy 🔸 extra tipp (nagyobb szórás, kisebb tét). core: [min, max] odds. */
export function publicTier(s, core = [1.5, 2.49]) {
  const o = Number(s.soft_odds);
  return o >= core[0] && o <= core[1] ? 'fo' : 'extra';
}

const startText = (t) => new Date(t).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Előfizetői jelzés (HTML). */
export function formatPublicSignal(s, { id, titles, stake = {}, improvedFrom } = {}) {
  const minutes = Math.round((new Date(s.commence_time) - Date.now()) / 60000);
  const units = publicStake(s, stake);
  const lines = [];
  if (improvedFrom) lines.push(`🔔 <b>Jobb odds érhető el</b> (eddig ${improvedFrom})`, '');
  lines.push(
    `💎 <b>${BRAND}</b>${id ? ` · #${id}` : ''}`,
    ...(stake.core ? [publicTier(s, stake.core) === 'fo' ? '⭐ <b>Fő tipp</b>' : '🔸 <b>Extra tipp</b> <i>– nagyobb szórás, kisebb tét</i>'] : []),
    `${sportEmoji(s.sport_key)} ${esc(sportHu(s.sport_key))} · ${esc(leagueName(s.sport_key, titles))}`,
    `<code>${esc(huName(s.home_team))}</code> – <code>${esc(huName(s.away_team))}</code>`,
    `🕒 ${startText(s.commence_time)}${untilHu(minutes)}`,
    ``,
    `👉 <b>${esc(describeSelection({ market: s.market, name: huName(s.outcome_name), point: s.point == null ? undefined : Number(s.point) }, s))}</b>`,
    `Odds most: <b>${Number(s.soft_odds).toFixed(2)}</b> · fair: ${Number(s.fair_odds).toFixed(2)} · előny: <b>${pct(Number(s.edge), true)}</b>`,
    ...(s.source === 'tmp' ? ['🇭🇺 Ez az odds magyar irodánál is elérhető']
      : s.tmp_odds != null && Number(s.tmp_odds) >= Number(s.min_odds)
        ? [`🇭🇺 TippmixPrón is megjátszható: <b>${Number(s.tmp_odds).toFixed(2)}</b> (min. ${Number(s.min_odds).toFixed(2)})`] : []),
    `✅ Csak akkor, ha az odds <b>≥ ${Number(s.min_odds).toFixed(2)}</b>`,
    `💰 Tét: <b>${u(units)} egység</b> <i>(1 egység = a bankroll ${u(stake.unitPct ?? 1)}%-a)</i>`,
    ``,
    `<i>Value-tipp: hosszú távon nyer, nem minden egyes fogadáson. 18+ · Játssz felelősen.</i>`,
  );
  return lines.join('\n');
}

const RESULT_ICON = { nyert: '✅', fel_nyert: '✅', vesztett: '❌', fel_vesztett: '❌', 'visszajár': '↩️' };
const RESULT_HU = { nyert: 'nyert', fel_nyert: 'félig nyert', vesztett: 'vesztett', fel_vesztett: 'félig vesztett', 'visszajár': 'visszajár' };

/**
 * Napi eredményposzt.
 * rows: az adott nap (budapesti idő) nyilvánosan kiküldött jelzései; stats: db.publicReport() – a csatorna összes tippje az indulás óta
 */
export function formatDailyResults(rows, stats, { dayLabel, core, bonusDay = false, postedLater = 0 } = {}) {
  const settled = rows.filter((r) => r.result);
  const open = rows.length - settled.length;
  const won = settled.filter((r) => /nyert/.test(r.result)).length;
  const lost = settled.filter((r) => /vesztett/.test(r.result)).length;
  const profit = settled.reduce((a, r) => a + Number(r.profit ?? 0), 0);
  // Az ajánlott (nyilvánosan kiírt) tétekkel: profit × tét egységben; 1 egység = a bankroll 1%-a
  const staked = settled.filter((r) => r.public_stake != null);
  const profitStake = staked.reduce((a, r) => a + Number(r.profit ?? 0) * Number(r.public_stake), 0);
  const sgn = (x) => (x >= 0 ? '+' : '');
  const list = settled.map((r) => {
    const sel = describeSelection({ market: r.market, name: huName(r.outcome_name), point: r.point == null ? undefined : Number(r.point) }, r);
    const score = r.home_score != null ? ` (${r.home_score}–${r.away_score})` : '';
    const tag = core && publicTier(r, core) === 'extra' ? '🔸 ' : '';
    return `${RESULT_ICON[r.result] ?? '•'} ${tag}${r.public_no ? `#${r.public_no} ` : ''}${esc(huName(r.home_team))} – ${esc(huName(r.away_team))} · ${esc(sel)} @${Number(r.soft_odds).toFixed(2)} → ${RESULT_HU[r.result] ?? r.result}${score}`;
  });
  const out = [
    `📊 <b>${BRAND} – ${esc(dayLabel ?? 'tegnapi')} eredmények</b>`,
    ``,
    ...list,
  ];
  if (!rows.length) {
    // Tipp nélküli nap: rövid jelzés, hogy nem maradt el a poszt – alatta az összesítő
    if (postedLater) {
      // Tegnap is ment ki tipp, csak a meccse később kezdődik – az a saját napjának összesítőjében szerepel
      out.push(postedLater > 1
        ? `Tegnap kezdődő meccsre nem volt tippünk. A tegnap kiküldött ${postedLater} tipp meccse később lesz – azok a saját napjuk összesítőjében szerepelnek.`
        : `Tegnap kezdődő meccsre nem volt tippünk. A tegnap kiküldött tipp meccse később lesz – az a saját napja összesítőjében szerepel.`);
    } else {
      out.push(`Tegnap nem volt a küszöböt elérő tipp. Ilyenkor inkább kimaradunk, mint hogy gyengébb tippet adjunk – a hosszú távú előny a fegyelemből jön.`);
    }
  }
  if (bonusDay) {
    // A weboldal (foci-telegram-bot) hajnalban +1 napot adott minden lejáró tagnak és előfizetőnek
    out.push(``, `🎁 <b>Mivel tegnapra nem volt tipp, minden előfizető és VIP-tag hozzáférése 1 nappal meghosszabbodott</b> – a plusz nap ingyenes, nincs teendőd.`);
  }
  if (core && settled.some((r) => publicTier(r, core) === 'extra')) out.push(``, `<i>🔸 = extra tipp (nagyobb szórás, kisebb tét)</i>`);
  if (rows.length) out.push(
    ``,
    `Napi mérleg: <b>${won} nyert / ${lost} vesztett</b>${open ? ` · ${open} még nincs elszámolva` : ''}`,
    `Profit: <b>${profit >= 0 ? '+' : ''}${u(profit.toFixed(2))} egység</b> <i>(1 egységes tétekkel)</i>`,
  );
  if (staked.length) out.push(`Az ajánlott tétekkel: <b>${sgn(profitStake)}${u(profitStake.toFixed(2))} egység</b> <i>(a bankroll ${sgn(profitStake)}${u(profitStake.toFixed(2))}%-a)</i>`);
  if (stats && stats.elszamolt) {
    const head = stats.since
      ? `📈 <b>A csatorna eddigi tippjei</b> (${new Date(stats.since).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' }).replace(/\.$/, '')} óta)`
      : `📈 <b>A csatorna utolsó ${stats.days ?? 30} napja</b>`;
    out.push(
      ``,
      head,
      `${stats.elszamolt} elszámolt tipp · ${stats.nyert ?? 0} nyert / ${stats.vesztett ?? 0} vesztett · profit ${stats.profit >= 0 ? '+' : ''}${u(Number(stats.profit).toFixed(2))} egység · ROI ${pct(stats.profit / stats.elszamolt, true)} <i>(1 egységes tétekkel)</i>`,
    );
    if (stats.tet > 0) {
      out.push(`Az ajánlott tétekkel: <b>${sgn(stats.profit_tet)}${u(Number(stats.profit_tet).toFixed(2))} egység</b> · ROI ${pct(stats.profit_tet / stats.tet, true)} <i>(a bankroll ${sgn(stats.profit_tet)}${u(Number(stats.profit_tet).toFixed(2))}%-a)</i>`);
    }
    if (stats.atlag_clv != null) {
      out.push(`CLV: <b>${pct(stats.atlag_clv, true)}</b> · pozitív CLV: ${pct(stats.pozitiv_clv_arany)}`);
    }
    out.push(`<i>A CLV azt méri, mennyivel kaptunk jobb oddsot a meccs előtti végső piaci árnál. Ha tartósan pozitív, a tippek valódi előnyt hordoznak – rövid távon a profit ettől még ingadozik.</i>`);
  }
  return out.join('\n');
}

const timeText = (t) => new Date(t).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });
const selText = (r) => describeSelection({ market: r.market, name: huName(r.outcome_name), point: r.point == null ? undefined : Number(r.point) }, r);

/** Kezdés előtti emlékeztető (egy üzenetben az összes hamarosan kezdődő tipp). */
export function formatReminder(rows, { now = new Date() } = {}) {
  if (!rows.length) return '';
  const out = [`⏰ <b>Hamarosan kezdődik</b>`, ``];
  for (const r of rows) {
    const mins = Math.max(0, Math.round((new Date(r.commence_time) - now) / 60000));
    out.push(
      `${sportEmoji(r.sport_key)} ${r.public_no ? `<b>#${r.public_no}</b> ` : ''}${esc(huName(r.home_team))} – ${esc(huName(r.away_team))}`,
      `🕒 ${timeText(r.commence_time)} (${mins} perc múlva) · 👉 ${esc(selText(r))}`,
      `✅ Csak ha az odds <b>≥ ${Number(r.min_odds).toFixed(2)}</b>${r.public_stake != null ? ` · 💰 ${u(Number(r.public_stake))} egység` : ''}`,
      ``,
    );
  }
  out.push(`<i>Ha még nem tetted meg: most van rá utoljára idő. Ha az odds a minimum alá esett, hagyd ki.</i>`);
  return out.join('\n');
}

/** Meccs utáni eredményjelzés (az elszámolás után). A profit az ajánlott téttel, ha az ismert, különben 1 egységgel. */
export function formatResults(rows) {
  if (!rows.length) return '';
  const out = [`🏁 <b>Lefutott tipp${rows.length > 1 ? 'ek' : ''}</b>`, ``];
  for (const r of rows) {
    const score = r.home_score != null ? ` (${r.home_score}–${r.away_score})` : '';
    const stake = r.public_stake != null ? Number(r.public_stake) : 1;
    const p = Number(r.profit ?? 0) * stake;
    out.push(
      `${RESULT_ICON[r.result] ?? '•'} ${r.public_no ? `<b>#${r.public_no}</b> ` : ''}${esc(huName(r.home_team))} – ${esc(huName(r.away_team))}${score}`,
      `${esc(selText(r))} @${Number(r.soft_odds).toFixed(2)} → <b>${RESULT_HU[r.result] ?? esc(r.result)}</b> · ${p >= 0 ? '+' : ''}${u(p.toFixed(2))} egység`,
      ``,
    );
  }
  out.push(`<i>A napi összesítő reggel jön. Value-tipp: hosszú távon nyer, nem minden egyes fogadáson.</i>`);
  return out.join('\n');
}

/**
 * Hosszú üzenet szétvágása soronként a Telegram 4096 karakteres korlátja alatt (HTML-címkék soron belül maradnak).
 * A második résztől a darabok elejére "(folytatás)" jelölés kerül.
 */
export function splitMessage(text, limit = 3800) {
  const lines = String(text).split('\n');
  const parts = [];
  let cur = [];
  let len = 0;
  for (const line of lines) {
    if (cur.length && len + line.length + 1 > limit) {
      parts.push(cur.join('\n'));
      cur = ['<i>(folytatás)</i>']; len = cur[0].length + 1;
    }
    cur.push(line); len += line.length + 1;
  }
  if (cur.length) parts.push(cur.join('\n'));
  return parts;
}

/** Az előző budapesti nap [kezdet, vég) időpontjai és címkéje (pl. "november 8-i"). */
export function yesterdayRange(now = new Date()) {
  const today = now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' }); // YYYY-MM-DD
  const [y, m, d] = today.split('-').map(Number);
  const mid = (Y, M, D) => {
    // budapesti éjfél UTC-ben (téli/nyári idő kezelve)
    const guess = Date.UTC(Y, M - 1, D);
    const wall = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'Europe/Budapest' }));
    const utc = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
    return new Date(guess - (wall - utc));
  };
  const end = mid(y, m, d);
  const start = new Date(end.getTime() - 24 * 3600e3 + 12 * 3600e3); // átállás-biztos: dél, majd vissza éjfélre
  const sDay = start.toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' }).split('-').map(Number);
  const realStart = mid(sDay[0], sDay[1], sDay[2]);
  const label = realStart.toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' }).replace(/\.$/, '') + '-i';
  return { start: realStart, end, label };
}

/**
 * A TippmixPro ára a jelzés kimenetelére a (TippmixPro-val dúsított) eseménylistából; null, ha nincs párosítva.
 * Gólszámnál/hendikepnél a vonalnak is egyeznie kell.
 */
export function tmpPriceFor(events, s, book = 'tippmixpro') {
  const ev = (events ?? []).find((e) => e.id === s.event_id);
  const mk = ev?.bookmakers?.find((b) => b.key === book)?.markets?.find((m) => m.key === s.market);
  const same = (a, b) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b));
  const o = mk?.outcomes?.find((x) => x.name === s.outcome_name && (s.market === 'h2h' || same(x.point, s.point)));
  return o && o.price > 1 ? Number(o.price) : null;
}
