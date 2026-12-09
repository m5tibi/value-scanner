// "📋 Napi meccselőzetes" – reggeli plusz szolgáltatás a nyilvános csatornában (nem tipp, nem számít a statisztikába).
// A Pinnacle 1X2-reálesélyeiből és fő gólvonalából Poisson-modellel becsüli a két csapat várható gólszámát, ebből:
//   • 6+ gól (5,5 felett) esélye   • mindkét csapat szerez gólt (BTTS) esélye   • a nap favoritjai
// Ahol a TippmixPro oddsa is megvan (5,5 felett, 1X2), kiírja, és 💎-vel jelöli, ha a fair fölött áraz.
import { devig } from './devig.js';
import { huName } from './names.js';
import { leagueName } from './public.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const pct0 = (p) => `${Math.round(p * 100)}%`;
const odd = (x) => Number(x).toFixed(2).replace('.', ',');

// ---- Poisson ----
const fact = [1]; for (let i = 1; i <= 30; i++) fact[i] = fact[i - 1] * i;
export const pois = (k, l) => Math.exp(-l) * l ** k / fact[k];
export const cdf = (k, l) => { let s = 0; for (let i = 0; i <= k; i++) s += pois(i, l); return s; };

/** P(over) egy gólvonalra (fél, egész és negyed vonal is; egész vonalon a visszajárót kivéve). */
export function pOver(line, l) {
  const frac = Math.round((line % 1) * 100) / 100;
  if (frac === 0.25 || frac === 0.75) return (pOver(line - 0.25, l) + pOver(line + 0.25, l)) / 2;
  if (frac === 0) { const push = pois(line, l); return (1 - cdf(line, l)) / (1 - push); }
  return 1 - cdf(Math.floor(line), l);
}

/** Várható összgól (λ), amely mellett P(over line) = p. */
export function solveLambda(line, p) {
  let lo = 0.1, hi = 9;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (pOver(line, m) < p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** λ szétosztása hazai/vendég részre úgy, hogy P(hazai nyer) − P(vendég nyer) egyezzen a piacéval. */
export function splitLambda(l, pHome, pAway) {
  const diff = (r) => {
    const lh = l * r, la = l * (1 - r);
    let h = 0, a = 0;
    for (let i = 0; i <= 15; i++) for (let j = 0; j <= 15; j++) {
      const p = pois(i, lh) * pois(j, la);
      if (i > j) h += p; else if (j > i) a += p;
    }
    return h - a;
  };
  const target = pHome - pAway;
  let lo = 0.02, hi = 0.98;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (diff(m) < target) lo = m; else hi = m; }
  const r = (lo + hi) / 2;
  return [l * r, l * (1 - r)];
}

/** Egy Odds API-esemény (Pinnacle + esetleg TippmixPro) → előzetes-sor, vagy null. */
export function buildPreview(ev, devigMethod = 'power') {
  if (!/^soccer_/.test(ev.sport_key ?? '')) return null;
  const pin = (ev.bookmakers ?? []).find((b) => b.key === 'pinnacle');
  const mk = (b, key) => b?.markets?.find((m) => m.key === key);
  const h2h = mk(pin, 'h2h');
  const draw = h2h?.outcomes?.find((o) => o.name === 'Draw');
  const home = h2h?.outcomes?.find((o) => o.name === ev.home_team);
  const away = h2h?.outcomes?.find((o) => o.name === ev.away_team);
  if (!draw || !home || !away) return null;
  const [pH, pD, pA] = devig([home.price, draw.price, away.price], devigMethod);
  // Fő gólvonal: ahol az over és az under ára a legközelebb van egymáshoz
  const tot = mk(pin, 'totals')?.outcomes ?? [];
  let best = null;
  for (const o of tot.filter((x) => x.name === 'Over')) {
    const u = tot.find((x) => x.name === 'Under' && x.point === o.point);
    if (!u) continue;
    const gap = Math.abs(o.price - u.price);
    if (!best || gap < best.gap) best = { point: o.point, over: o.price, under: u.price, gap };
  }
  if (!best) return null;
  const [pOv] = devig([best.over, best.under], devigMethod);
  const lam = solveLambda(best.point, pOv);
  const [lh, la] = splitLambda(lam, pH, pA);
  const p6 = 1 - cdf(5, lam);
  const btts = (1 - Math.exp(-lh)) * (1 - Math.exp(-la));
  const tmp = (ev.bookmakers ?? []).find((b) => b.key === 'tippmixpro');
  const tOver55 = mk(tmp, 'totals')?.outcomes?.find((o) => o.name === 'Over' && o.point === 5.5)?.price ?? null;
  const t12 = mk(tmp, 'h2h')?.outcomes ?? [];
  const tPrice = (n) => t12.find((o) => o.name === n)?.price ?? null;
  return {
    event_id: ev.id, sport_key: ev.sport_key, home_team: ev.home_team, away_team: ev.away_team, commence_time: ev.commence_time,
    data: { lam, lh, la, p6, btts, pH, pD, pA, line: best.point,
      tmp: { over55: tOver55, home: tPrice(ev.home_team), draw: tPrice('Draw'), away: tPrice(ev.away_team) } },
  };
}

const startHu = (t) => new Date(t).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });

// ---- Ellentmondás-szűrés: az előzetes és a nyilvános tippek ne mondjanak egymásnak ellent ----
// Rovat-jelölések: 'goals' (sok gól), 'btts' (mindkét csapat szerez gólt), 'fav:<csapat>' (a nap favoritja)
export function conflicts(tag, tip) {
  const under = tip.market === 'totals' && tip.outcome_name === 'Under';
  if (tag === 'goals') return under;                                          // sok gól ↔ gólszám alatt
  if (tag === 'btts') return under && Number(tip.point) <= 2.5;               // mindkettő betalál ↔ 2,5 alatt vagy kevesebb
  if (tag.startsWith('fav:')) {
    const fav = tag.slice(4);
    if (tip.market === 'h2h') return tip.outcome_name !== fav;               // favorit ↔ döntetlen vagy az ellenfél
    if (tip.market === 'spreads') return tip.outcome_name !== fav;           // favorit ↔ az ellenfél hendikepje / DNB
  }
  return false;
}

/** Rovatok kiválasztása; a már kiküldött nyilvános tippekkel ellentétes meccs abba a rovatba nem kerül be. */
export function selectPreview(rows, { limits = {}, tipsByEvent = {}, fallback = true } = {}) {
  const L = { p6: 0.10, btts: 0.58, fav: 0.72, max: 10, ...limits };
  const first = pick(rows, L, tipsByEvent);
  // Csendes nap: ha egyik rovatba sem jut meccs, rovatonként a legjobb 3 kerül be (enyhébb alsó határral)
  if (fallback && !first.goals.length && !first.btts.length && !first.favs.length) {
    const r = pick(rows, { p6: 0.06, btts: 0.50, fav: 0.60, max: 3 }, tipsByEvent);
    return { ...r, quiet: true };
  }
  return first;
}

function pick(rows, L, tipsByEvent) {
  const ok = (r, tag) => !(tipsByEvent[r.event_id] ?? []).some((t) => conflicts(tag, t));
  const goals = rows.filter((r) => r.data.p6 >= L.p6 && ok(r, 'goals')).sort((a, b) => b.data.p6 - a.data.p6).slice(0, L.max);
  const btts = rows.filter((r) => r.data.btts >= L.btts && ok(r, 'btts')).sort((a, b) => b.data.btts - a.data.btts).slice(0, L.max);
  const favs = rows.map((r) => {
    const homeFav = r.data.pH >= r.data.pA;
    return { r, p: homeFav ? r.data.pH : r.data.pA, team: homeFav ? r.home_team : r.away_team, price: homeFav ? r.data.tmp?.home : r.data.tmp?.away };
  }).filter((x) => x.p >= L.fav && ok(x.r, `fav:${x.team}`)).sort((a, b) => b.p - a.p).slice(0, L.max);
  // Mit listáztunk – a későbbi tippeknél ehhez mérünk
  const listed = {};
  const add = (id, tag) => { (listed[id] ??= []).push(tag); };
  goals.forEach((r) => add(r.event_id, 'goals'));
  btts.forEach((r) => add(r.event_id, 'btts'));
  favs.forEach((x) => add(x.r.event_id, `fav:${x.team}`));
  return { goals, btts, favs, listed };
}

/** Ellentmond-e egy nyilvános tipp az aznapi előzetesnek? listed: { event_id: [tag, ...] } */
export function previewConflict(listed, tip) {
  return (listed?.[tip.event_id] ?? []).some((tag) => conflicts(tag, tip));
}

/** A reggeli poszt. A rovatokba a kínálattól függően kerül 0–10 meccs (küszöb felett). */
export function formatPreview(rows, { dayLabel = '', titles = {}, limits = {}, tipsByEvent = {}, selection } = {}) {
  const match = (r) => `${esc(huName(r.home_team))} – ${esc(huName(r.away_team))} <i>(${esc(leagueName(r.sport_key, titles))}, ${startHu(r.commence_time)})</i>`;
  const tmpTag = (price, p) => (price ? ` · 🇭🇺 ${odd(price)}${price * p > 1 ? ' 💎' : ''}` : '');
  const { goals, btts, favs, quiet } = selection ?? selectPreview(rows, { limits, tipsByEvent });
  if (!goals.length && !btts.length && !favs.length) return null;

  const out = [`📋 <b>Napi meccselőzetes${dayLabel ? ` – ${dayLabel}` : ''}</b>`];
  if (quiet) out.push('<i>Csendesebb nap – kiemelkedő meccs nincs, ezek állnak a legközelebb.</i>');
  if (goals.length) {
    out.push('', '⚽ <b>Sok gól (5,5 felett)</b>');
    goals.forEach((r, i) => out.push(`${i + 1}. ${match(r)}\n    várható ${odd(r.data.lam).replace(/0$/, '')} gól · 6+ gól: <b>${pct0(r.data.p6)}</b> (fair ${odd(1 / r.data.p6)})${tmpTag(r.data.tmp?.over55, r.data.p6)}`));
  }
  if (btts.length) {
    out.push('', '🎯 <b>Mindkét csapat szerez gólt</b>');
    btts.forEach((r, i) => out.push(`${i + 1}. ${match(r)}\n    esély: <b>${pct0(r.data.btts)}</b> (fair ${odd(1 / r.data.btts)})`));
  }
  if (favs.length) {
    out.push('', '🏆 <b>A nap favoritjai</b>');
    favs.forEach((x, i) => out.push(`${i + 1}. ${match(x.r)}\n    <b>${esc(huName(x.team))}</b> győzelem: <b>${pct0(x.p)}</b> (fair ${odd(1 / x.p)})${tmpTag(x.price, x.p)}`));
  }
  out.push('', '<i>Előzetes a piaci oddsokból számolva – nem fogadási tipp, nem számít bele a statisztikába. 🇭🇺 = magyar irodai odds, 💎 = a fair fölött.</i>', '<i>18+ · Játssz felelősen.</i>');
  return out.join('\n');
}
