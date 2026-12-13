// Privát lóverseny-lista (brit/ír futamok, OddsRelay each-way adat): each-way jelöltek a Betlabelhez.
// A fair győzelmi esélyt a tőzsdei győztes-árakból számoljuk (árrés nélkül), a Top 3 fair esélyét
// Harville-modellel. Minimum = fair odds × (1 + RACING_MARGIN), alapból +5%.

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const c2 = (x) => (x == null ? '–' : Number(x).toFixed(2).replace('.', ','));
const timeHu = (t) => new Date(t).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });

/** P(az i-edik ló az első k között) Harville-modellel; p: győzelmi esélyek (összegük 1). k ≤ 3. */
export function harvilleTopK(p, k = 3) {
  const n = p.length, out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = p[i];
    if (k >= 2) for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const rj = 1 - p[j];
      if (rj <= 0) continue;
      s += p[j] * p[i] / rj;
      if (k >= 3) for (let m = 0; m < n; m++) {
        if (m === i || m === j) continue;
        const rjm = 1 - p[j] - p[m];
        if (rjm <= 0) continue;
        s += p[j] * (p[m] / rj) * (p[i] / rjm);
      }
    }
    out[i] = Math.min(1, s);
  }
  return out;
}

const minBy = (arr, f) => arr.reduce((a, b) => (a == null || f(b) < f(a) ? b : a), null);
const maxBy = (arr, f) => arr.reduce((a, b) => (a == null || f(b) > f(a) ? b : a), null);

/** Egy futam feldolgozása: futónként legjobb iroda-ár, tőzsdei ár, fair győzelmi és Top 3 esély. */
export function analyzeRace(ev) {
  const m = (ev.markets ?? []).find((x) => x.key === 'each_way') ?? (ev.markets ?? [])[0];
  const rs = (m?.outcomes ?? []).map((o) => {
    const backs = (o.back ?? []).filter((b) => Number(b.price) > 1);
    const best = maxBy(backs, (b) => Number(b.price));
    const layWin = minBy((o.lay?.win ?? []).filter((x) => Number(x.price) > 1), (x) => Number(x.price));
    const layPlace = minBy((o.lay?.place ?? []).filter((x) => Number(x.price) > 1), (x) => Number(x.price));
    const ref = layWin ? Number(layWin.price) : best ? Number(best.price) : null;
    return { name: o.name, best, backs, layWin, layPlace, ref };
  }).filter((r) => r.ref);
  const inv = rs.map((r) => 1 / r.ref);
  const sum = inv.reduce((a, b) => a + b, 0);
  const pWin = inv.map((x) => x / sum);
  const pTop3 = harvilleTopK(pWin, 3);
  rs.forEach((r, i) => { r.pWin = pWin[i]; r.pTop3 = pTop3[i]; });
  // Teljességi ellenőrzés: ha a mezőny csak részben van az adatban, a hiányzó lovak esélye a meglévőkre
  // terülne, és a minimumok túl alacsonyak lennének. Teljes mezőnynél az irodai (medián) árak összesített
  // esélye 100% feletti (árrés), a tőzsdei győztes-áraké 100% körüli.
  const medians = rs.map((r) => {
    const ps = (r.backs ?? []).map((b) => Number(b.price)).sort((a, b) => a - b);
    return ps.length ? ps[Math.floor(ps.length / 2)] : null;
  });
  const bookBook = medians.every((x) => x) ? medians.reduce((a, x) => a + 1 / x, 0) : null;
  const lays = rs.filter((r) => r.layWin);
  const layBook = lays.length === rs.length ? lays.reduce((a, r) => a + 1 / Number(r.layWin.price), 0) : null;
  return { venue: ev.venue, time: ev.commence_time, field: rs.length, exchange: lays.length / Math.max(1, rs.length), runners: rs, bookBook, layBook };
}

/** Brit/ír futam-e (az OddsRelay a külföldi pályákat országkóddal jelöli, az ausztrál/ázsiai futamok éjjel vannak). */
export function isUkIe(ev, { fromHour = 11, toHour = 23 } = {}) {
  if (/\([A-Z]{2,3}\)/.test(String(ev.venue ?? ''))) return false;
  const h = Number(new Date(ev.commence_time).toLocaleString('en-GB', { timeZone: 'Europe/Budapest', hour: '2-digit', hour12: false }));
  return h >= fromHour && h < toHour;
}

/** Each-way jelöltek: 8–16 futós futam, a ló legjobb iroda-ára minOdds és maxOdds között, és van tőzsdei ár. */
/** Teljes-e a futam az adatban: az irodai árak összesített esélye legalább minBook (alap 1,05). */
export function isComplete(a, { minBook = 1.05, minLayBook = 0.85 } = {}) {
  if (a.bookBook == null || a.bookBook < minBook) return false;
  if (a.layBook != null && a.layBook < minLayBook) return false;
  return true;
}

/** Becsült Betlabel-ár: a győztes ≈ a legjobb brit irodai ár, a Top 3 = 1 + (győztes − 1) / ratio
 *  (a Betlabel a Top 3-at fix képlettel számolja a győztes-oddsból; 2026-12-13-i mérés: ratio ≈ 5,5). */
export function betlabelEstimate(bestWin, ratio = 5.5, shortRatio = 7.5) {
  const w = Number(bestWin);
  if (!(w > 1)) return null;
  // 3 alatti győztes-oddsnál a Betlabel a Top 3-at alacsonyabbra árazza (2026-12-13, Carlisle: 2,375 → 1,167; 2,625 → 1,222)
  return { win: w, top3: 1 + (w - 1) / (w < 3 ? shortRatio : ratio) };
}

/**
 * Jelöltek: futamonként a lovak, amelyeknél a becsült Betlabel-ár (győztes vagy Top 3) eléri a minimumot.
 * blFilter = false esetén a régi viselkedés: a minOdds–maxOdds sáv legesélyesebb lovai, szűrés nélkül.
 */
export function selectEwCandidates(events, { now = Date.now(), windowH = 6, minField = 8, maxField = 16, minOdds = 4, maxOdds = 20, minExchange = 0.7, margin = 0.05, maxPerRace = 5, blFilter = true, blRatio = 5.5, blMinField = 6 } = {}) {
  const out = [];
  for (const ev of events) {
    const t = new Date(ev.commence_time).getTime();
    if (!(t > now && t - now <= windowH * 3600e3) || !isUkIe(ev)) continue;
    const a = analyzeRace(ev);
    if (a.field < minField || a.field > maxField || a.exchange < minExchange || !isComplete(a)) continue;
    let picks = a.runners
      .filter((r) => r.layWin && r.best && Number(r.best.price) >= minOdds && Number(r.best.price) <= maxOdds)
      .map((r) => {
        const minWin = (1 / r.pWin) * (1 + margin), minTop3 = (1 / r.pTop3) * (1 + margin);
        const bl = betlabelEstimate(r.best.price, blRatio);
        const edgeWin = bl ? bl.win * r.pWin - 1 : null, edgeTop3 = bl ? bl.top3 * r.pTop3 - 1 : null;
        return { ...r, minWin, minTop3, bl, edgeWin, edgeTop3, okWin: !!bl && bl.win >= minWin, okTop3: !!bl && bl.top3 >= minTop3 };
      });
    if (blFilter) {
      // 5 futós (és kisebb) mezőnyben a Betlabel a Top 3-at nem a képlettel, hanem jóval alacsonyabban árazza
      // (2026-12-13, Wincanton: 1,04–1,42 a becsült 1,34–1,82 helyett), ott a becslés nem használható.
      if (a.field < blMinField) continue;
      picks = picks.filter((p) => p.okWin || p.okTop3)
        .sort((x, y) => Math.max(y.okWin ? y.edgeWin : -1, y.okTop3 ? y.edgeTop3 : -1) - Math.max(x.okWin ? x.edgeWin : -1, x.okTop3 ? x.edgeTop3 : -1))
        .slice(0, maxPerRace);
    } else {
      picks = picks.sort((x, y) => y.pTop3 - x.pTop3).slice(0, maxPerRace);
    }
    if (picks.length) out.push({ ...a, picks });
  }
  return out.sort((x, y) => new Date(x.time) - new Date(y.time));
}

const pctS = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`;

export function formatRacingDigest(races, { label, maxRaces = 15, blFilter = true } = {}) {
  const head = `🏇 <b>Lóverseny – megfogadható jelöltek</b>${label ? ` (${esc(label)})` : ''}`;
  if (!races.length) {
    return blFilter
      ? `${head}\n\nA következő órákban nincs olyan ló, ahol a becsült Betlabel-odds eléri a minimumot.`
      : `${head}\n\nA következő órákban nincs brit/ír futam elég tőzsdei adattal.`;
  }
  const L = [head, blFilter
    ? '<i>Csak azok a lovak, ahol a becsült Betlabel-odds eléri a minimumot (fair + 5%). Becslés: győztes ≈ legjobb brit iroda, Top 3 ≈ 1 + (győztes − 1) / 5,5. Fogadás előtt nézd meg a valós oddsot!</i>'
    : '<i>Győztes / Top 3: a Betlabelen ennyi kell legalább (fair + 5%).</i>'];
  for (const r of races.slice(0, maxRaces)) {
    L.push('', `<b>${esc(r.venue)}</b> · ${timeHu(r.time)} · ${r.field} futó`);
    for (const p of r.picks) {
      if (blFilter && p.bl) {
        const what = [p.okTop3 ? `✅ Top 3 (${pctS(p.edgeTop3)})` : null, p.okWin ? `✅ győztes (${pctS(p.edgeWin)})` : null].filter(Boolean).join(' · ');
        L.push(`• <code>${esc(p.name)}</code> · Betlabel kb. ${c2(p.bl.win)} / ${c2(p.bl.top3)}`,
          `  kell: győz ≥ <b>${c2(p.minWin)}</b> · Top 3 ≥ <b>${c2(p.minTop3)}</b> → ${what}`);
      } else {
        const ex = r.field >= 8 && p.layPlace && Number(p.layPlace.places) === 3 && Number(p.layPlace.price) < p.minWin ? ` · tőzsde hely ${c2(p.layPlace.price)}` : '';
        L.push(`• <code>${esc(p.name)}</code> · iroda ${c2(p.best.price)} · győz ≥ <b>${c2(p.minWin)}</b> · Top 3 ≥ <b>${c2(p.minTop3)}</b>${ex}`);
      }
    }
  }
  if (races.length > maxRaces) L.push('', `<i>…és még ${races.length - maxRaces} futam.</i>`);
  L.push('', '<i>Csak kis téttel. A Top 3 a futam napján jelenik meg a Betlabelen. 18+</i>');
  return L.join('\n');
}

export async function fetchEachWay(key, fetchFn = fetch) {
  const r = await fetchFn('https://api.oddsrelay.io/v2/odds/each-way?region=uk&sports=horse_racing', { headers: { Authorization: `Bearer ${key}`, 'Accept-Encoding': 'gzip' } });
  if (!r.ok) throw new Error(`OddsRelay HTTP ${r.status}`);
  const body = await r.json();
  return { events: Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [], remaining: r.headers?.get?.('x-tokens-remaining') ?? null };
}
