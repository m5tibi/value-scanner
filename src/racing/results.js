// Lóverseny-eredmények (PuntersEdge /racing/results) és az ajánlások elszámolása.
import { racesOf } from './puntersedgeProbe.js';
import { sameName } from '../tipstrr/eval.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const c2 = (x) => `${x > 0 ? '+' : ''}${Number(x).toFixed(2).replace('.', ',')}`;
const pctS = (x) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1).replace('.', ',')}%`;

const POS_KEYS = ['position', 'finish_position', 'finishing_position', 'place', 'pos', 'finish', 'placing'];
const NAME_KEYS = ['name', 'runner_name', 'horse', 'horse_name'];
const pick = (o, keys) => { for (const k of keys) if (o?.[k] != null && o[k] !== '') return o[k]; return null; };

/** Tetszőleges formájú eredménylistából: [{ venue, start, final, placings: [{ name, pos }], scratched: [név] }].
 *  A versenyenként több lista is lehet (helyezettek, teljes sorrend): a leghosszabb helyezéses listát használjuk.
 *  A visszalépők külön listában vannak (scratchings stb.). */
export function parseResults(body) {
  return racesOf(body).map((r) => {
    let placings = [];
    const scratched = [];
    for (const [k, v] of Object.entries(r ?? {})) {
      if (!Array.isArray(v) || !v.length || typeof v[0] !== 'object') continue;
      if (/scratch|non_?runner|withdrawn|nr\b/i.test(k)) {
        for (const x of v) { const n = pick(x, NAME_KEYS) ?? pick(x?.runner, NAME_KEYS); if (n) scratched.push(n); }
        continue;
      }
      const list = v.map((x) => ({ name: pick(x, NAME_KEYS) ?? pick(x?.runner, NAME_KEYS), pos: Number(pick(x, POS_KEYS)) }))
        .filter((p) => p.name && p.pos > 0);
      if (list.length > placings.length) placings = list;
    }
    const status = String(r?.status ?? r?.result_status ?? '').toLowerCase();
    return { venue: r?.venue ?? r?.course ?? r?.meeting, start: r?.start_time ?? r?.off_time ?? r?.start ?? null,
      final: !status || /final|official|settled|result|complete|closed/.test(status), placings, scratched };
  }).filter((r) => r.venue && r.placings.length);
}

/** Egy ajánlás eredménye: { position, status } vagy null, ha a futam még nincs meg.
 *  Ha a ló nincs a helyezések között: visszalépett (nr), ha a visszalépők között van, különben nem ért be az elsők közé (lost). */
export function settleOne(pickRow, races) {
  const race = races.find((r) => sameName(r.venue, pickRow.venue)
    && (!r.start || Math.abs(new Date(r.start) - new Date(pickRow.start_time)) <= 20 * 60e3));
  if (!race || !race.final) return null;
  const p = race.placings.find((x) => sameName(x.name, pickRow.horse));
  if (!p) return (race.scratched ?? []).some((n) => sameName(n, pickRow.horse)) ? { position: null, status: 'nr' } : { position: null, status: 'lost' };
  return { position: p.pos, status: p.pos === 1 ? 'won' : p.pos <= 3 ? 'placed' : 'lost' };
}

export function formatSettlement({ label, settled, open, totals }) {
  const L = [`🏁 <b>Lóverseny-elszámolás</b>${label ? ` (${esc(label)})` : ''}`];
  const bySrc = (src) => settled.filter((x) => x.row.source === src && ['won', 'placed', 'lost'].includes(x.res.status));
  const block = (title, rows) => {
    if (!rows.length) return;
    const top3 = rows.filter((x) => x.res.status !== 'lost').length;
    const won = rows.filter((x) => x.res.status === 'won').length;
    const tp = rows.reduce((a, x) => a + (x.row.min_top3 == null ? 0 : x.res.status !== 'lost' ? Number(x.row.min_top3) - 1 : -1), 0);
    const wp = rows.reduce((a, x) => a + (x.row.min_win == null ? 0 : x.res.status === 'won' ? Number(x.row.min_win) - 1 : -1), 0);
    L.push('', `<b>${title}</b>: ${rows.length} ló · Top 3-ban: ${top3} (${Math.round(top3 / rows.length * 100)}%) · győztes: ${won}`,
      `A minimum oddson, 1-1 egységgel: Top 3 ${c2(tp)} · győztes ${c2(wp)} egység`);
  };
  block('Lista-jelöltek', bySrc('lista'));
  const tips = bySrc('tipstrr');
  if (tips.length) {
    block('Tipstrr-lovak', tips);
    for (const x of tips) L.push(`• ${esc(x.row.horse)} (${esc(x.row.venue)}): ${x.res.position ? `${x.res.position}. hely` : 'nem ért be az elsők közé'}${x.res.status === 'won' ? ' 🏆' : x.res.status === 'placed' ? ' ✅' : ' ❌'}`);
  }
  const nr = settled.filter((x) => x.res.status === 'nr').length;
  if (nr) L.push('', `<i>Nem indult / nincs az eredményben: ${nr} ló.</i>`);
  if (open) L.push(`<i>Még nincs végleges eredmény: ${open} ló (később újra megnézem).</i>`);
  if (totals?.length) {
    L.push('', '<b>Összesen eddig</b> (a minimum oddson):');
    for (const t of totals) {
      L.push(`${t.source === 'lista' ? 'Lista' : 'Tipstrr'}: ${t.n} ló · Top 3 ${t.top3} · Top 3 profit ${c2(t.top3_profit)}${t.top3_n ? ` (ROI ${pctS(t.top3_profit / t.top3_n)})` : ''} · győztes profit ${c2(t.win_profit)}${t.win_n ? ` (ROI ${pctS(t.win_profit / t.win_n)})` : ''}`);
    }
  }
  L.push('', '<i>A „minimum oddson” számolt profit azt méri, mennyire pontosak a minimumok: ha a modell jó, hosszú távon kb. +5% körül kell lennie. A tényleges Betlabel-odds ennél jobb vagy egyenlő.</i>');
  return L.join('\n');
}

export async function fetchResults(key, fetchFn = fetch) {
  const r = await fetchFn('https://api.puntersedge.online/v1/racing/results?country=GB,IE&category=horse', { headers: { 'X-API-Key': key } });
  if (!r.ok) throw new Error(`PuntersEdge results HTTP ${r.status}`);
  return r.json();
}
