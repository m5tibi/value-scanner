// Reggeli „90perc-jelöltek” (privát csatorna): az aznapi value-jelzések közül azok, amelyek a 90perc.hu
// VIP-szabályainak is megfelelnek, és olyan irodánál jöttek, ahol Tibi fogad (TippmixPro, illetve 1xBet-típusú
// iroda, mint a 22bet vagy a SpinBetter). A hajnali szűrővel együtt ez a VIP-tippek fő forrása.
//
// VIP-szabályok (a 90perc.hu-n): single odds legalább 1,50; döntetlen és Under tilos;
// az előny legalább +3%, de Over és ázsiai hendikep tippnél, valamint 1,50–1,69 és 2,10–2,50 közötti oddsnál +5%.
// Hendikep 2026-12-15 óta engedélyezett, de csak focinál (ázsiai vonal; a 0-s vonal = döntetlennél visszajár, DNB).

import { describeSelection } from './markets.js';
import { huName } from './names.js';
import { leagueName } from './public.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const c2 = (x) => Number(x).toFixed(2).replace('.', ',');
const pct = (x) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1).replace('.', ',')}%`;
const timeHu = (t) => new Date(t).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });

/** A jelzés aktuális (utoljára jelzett) oddsa, előnye és irodája. */
export function current(s) {
  return {
    odds: Number(s.notified_odds ?? s.soft_odds),
    edge: Number(s.notified_edge ?? s.edge),
    book: s.notified_book ?? s.soft_book,
  };
}

/** A VIP-hez szükséges előny a piac és az odds szerint. */
export function vipEdge(s, odds = current(s).odds) {
  if (s.market === 'totals') return 0.05;
  if (s.market === 'spreads' && Number(s.point) !== 0) return 0.05; // ázsiai hendikep (a DNB, azaz a 0-s vonal, sima single)
  if ((odds >= 1.5 && odds < 1.7) || (odds >= 2.1 && odds <= 2.5)) return 0.05;
  return 0.03;
}

/** Olyan irodánál jött-e, ahol fogadunk: TippmixPro-forrás vagy a megadott irodák (alap: 1xBet). */
export function playable(s, books = ['onexbet']) {
  return s.source === 'tmp' || books.includes(current(s).book);
}

/**
 * A VIP-szabályoknak megfelelő jelöltek, előny szerint csökkenő sorrendben, meccsenként a legjobb egy.
 * Kizárja: nem focis hendikep, döntetlen, Under, 1,50 alatti vagy maxOdds feletti odds, kevés előny.
 */
export function selectDigest(rows, { books = ['onexbet'], maxOdds = 3.5 } = {}) {
  const ok = rows.filter((s) => {
    if (s.excluded || !playable(s, books)) return false;
    if (s.market === 'spreads' && !String(s.sport_key ?? '').startsWith('soccer_')) return false;
    if (s.market === 'h2h' && /^draw$/i.test(s.outcome_name)) return false;
    if (s.market === 'totals' && !/^over$/i.test(s.outcome_name)) return false;
    if (!['h2h', 'totals', 'spreads'].includes(s.market)) return false;
    const { odds, edge } = current(s);
    return odds >= 1.5 && odds <= maxOdds && edge >= vipEdge(s, odds);
  });
  const best = new Map();
  for (const s of ok) {
    const prev = best.get(s.event_id);
    if (!prev || current(s).edge > current(prev).edge) best.set(s.event_id, s);
  }
  return [...best.values()].sort((a, b) => current(b).edge - current(a).edge);
}

/** Privát üzenet (HTML). VIP-minimum = fair odds × (1 + a szükséges előny). */
export function formatDigest(list, { dayLabel, titles = {} } = {}) {
  const head = `🌅 <b>90perc – mai value-jelöltek</b>${dayLabel ? ` (${esc(dayLabel)})` : ''}`;
  if (!list.length) {
    return [head, '', 'Ma reggel nincs olyan value-jelzés, amely a VIP-szabályoknak is megfelel, és TMP-n vagy 1xBet-típusú irodánál elérhető.',
      '<i>A szkenner napközben tovább figyel; az új jelzések a szokott módon jönnek.</i>'].join('\n');
  }
  const out = [head, ''];
  list.forEach((s, i) => {
    const { odds, edge } = current(s);
    const need = vipEdge(s, odds);
    const where = s.source === 'tmp' ? '🇭🇺 TMP' : '1xBet-típusú iroda';
    const pick = describeSelection({ market: s.market, name: huName(s.outcome_name), point: s.point == null ? undefined : Number(s.point) }, s);
    out.push(
      `<b>${i + 1}.</b> ${esc(leagueName(s.sport_key, titles))} · ${timeHu(s.commence_time)}`,
      `<code>${esc(huName(s.home_team))}</code> – <code>${esc(huName(s.away_team))}</code>`,
      `👉 <b>${esc(pick)}</b> · ${where}`,
      `Odds: <b>${c2(odds)}</b> · fair: ${c2(s.fair_odds)} · előny: <b>${pct(edge)}</b>`,
      `📌 VIP-hez legalább: <b>${c2(Number(s.fair_odds) * (1 + need))}</b> · nullszaldó: ${c2(s.fair_odds)}`,
      '',
    );
  });
  out.push('<i>Az odds a jelzés óta változhatott: csak akkor add ki VIP-nek, ha a rögzített odds is eléri a VIP-minimumot. 1X2-nél a korai kifizetés (2UP) tovább javít.</i>');
  return out.join('\n');
}
