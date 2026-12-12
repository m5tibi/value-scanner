// Tipstrr-tippek kiértékelése: foci a value bot meccselőzeteséből (Pinnacle-modell), ló az OddsRelay-adatból.
import { analyzeRace, isComplete } from '../racing/digest.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\((?:ire|gb|fr|ger|usa|aus|nz|saf|ity|jpn)\)/g, '')
  .replace(/\b(fc|cf|afc|sc|ac|cd|fk|sk|club|de|the)\b/g, '').replace(/[^a-z0-9]/g, '');
export const sameName = (a, b) => {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)));
};

const fact = (k) => (k <= 1 ? 1 : k * fact(k - 1));
const poisCdf = (k, lam) => { let s = 0; for (let i = 0; i <= k; i++) s += Math.exp(-lam) * lam ** i / fact(i); return s; };

/** Fair esély egy focitippre a meccselőzetes adataiból; null, ha nem számolható. */
export function footballFair(market, pv, { home, away }) {
  const d = pv.data ?? {};
  const side = (team) => (sameName(team, pv.home_team) || sameName(team, home) ? 'H' : sameName(team, pv.away_team) || sameName(team, away) ? 'A' : null);
  switch (market?.kind) {
    case 'btts': return d.btts == null ? null : market.side === 'yes' ? d.btts : 1 - d.btts;
    case '1x2': {
      if (market.team === 'draw') return d.pD ?? null;
      const s = side(market.team);
      return s === 'H' ? d.pH : s === 'A' ? d.pA : null;
    }
    case 'dnb': {
      const s = side(market.team);
      if (!s || d.pH == null) return null;
      return s === 'H' ? d.pH / (d.pH + d.pA) : d.pA / (d.pH + d.pA);
    }
    case 'total': {
      if (d.lam == null || market.line % 1 !== 0.5) return null;
      const under = poisCdf(Math.floor(market.line), d.lam);
      return market.side === 'under' ? under : 1 - under;
    }
    default: return null;
  }
}

/** A tipphez tartozó meccselőzetes (név + kezdés ±3 óra). */
export function findPreview(tip, previews) {
  return previews.find((p) => sameName(p.home_team, tip.home) && sameName(p.away_team, tip.away)
    && (!tip.start || Math.abs(new Date(p.commence_time) - new Date(tip.start)) <= 3 * 3600e3)) ?? null;
}

/** Ló-tipp minimumai az OddsRelay each-way adatából; null, ha a futam vagy a ló nem található. */
export function horseMins(tip, events, margin = 0.05) {
  const ev = events.find((e) => sameName(e.venue, tip.venue) && Math.abs(new Date(e.commence_time) - new Date(tip.start)) <= 15 * 60e3);
  if (!ev) return null;
  const a = analyzeRace(ev);
  if (!isComplete(a)) return null;
  const r = a.runners.find((x) => sameName(x.name, tip.selection));
  if (!r) return { race: a, runner: null };
  return { race: a, runner: r, minWin: (1 / r.pWin) * (1 + margin), minTop3: (1 / r.pTop3) * (1 + margin) };
}
