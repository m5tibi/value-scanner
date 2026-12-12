// Egyszeri OddsRelay-próba (lóverseny, each-way): mit ad a kulcs, mennyibe kerül egy hívás,
// és hogyan néz ki egy futam adata. Az eredmény a privát csatornába megy; a próbát egyszer futtatjuk
// (value_bot_state: oddsrelay_probe_v1). Csak akkor fut, ha az ODDSRELAY_API_KEY be van állítva.

const BASE = 'https://api.oddsrelay.io';
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function call(path, key, fetchFn) {
  const r = await fetchFn(`${BASE}${path}`, { headers: { Authorization: `Bearer ${key}`, 'Accept-Encoding': 'gzip' } });
  const head = (n) => r.headers?.get?.(n) ?? null;
  let body = null;
  try { body = await r.json(); } catch { /* nem JSON */ }
  return { ok: r.ok, status: r.status, body, tokens: { cost: head('x-tokens-cost'), remaining: head('x-tokens-remaining'), limit: head('x-tokens-limit'), reset: head('x-tokens-reset') } };
}

/** Egy futam rövid összefoglalója: futók legjobb back ára, helyezési feltétel, tőzsdei lay győztes/helyezés. */
export function summarizeRace(ev, maxRunners = 4) {
  const m = (ev.markets ?? []).find((x) => x.key === 'each_way') ?? (ev.markets ?? [])[0];
  const outs = (m?.outcomes ?? []).map((o) => {
    const backs = o.back ?? [];
    const best = backs.reduce((a, b) => (!a || b.price > a.price ? b : a), null);
    const lw = (o.lay?.win ?? []).reduce((a, b) => (!a || b.price < a.price ? b : a), null);
    const lp = (o.lay?.place ?? []).reduce((a, b) => (!a || b.price < a.price ? b : a), null);
    return { name: o.name, best, books: backs.length, layWin: lw, layPlace: lp };
  }).sort((a, b) => (a.best?.price ?? 999) - (b.best?.price ?? 999));
  const bookSet = new Set((m?.outcomes ?? []).flatMap((o) => (o.back ?? []).map((b) => b.bookmaker)));
  return { venue: ev.venue, time: ev.commence_time, runners: outs.length, books: [...bookSet], top: outs.slice(0, maxRunners) };
}

export function formatProbe({ quote, events, live, error }) {
  const L = ['🏇 <b>OddsRelay-próba (lóverseny, each-way)</b>', ''];
  if (error) return [...L, `❌ ${esc(error)}`].join('\n');
  if (quote) L.push(`Egy each-way hívás ára: <b>${esc(quote.cost ?? '?')}</b> token · maradék: ${esc(quote.remaining ?? '?')}`);
  if (events) L.push(`Mai/közeli lóversenyek (UK/IE): <b>${events.count}</b>${events.venues.length ? ` · pályák: ${esc(events.venues.slice(0, 8).join(', '))}` : ''}`);
  if (live) {
    L.push(`Each-way adat: <b>${live.races}</b> futam · tokenköltség: ${esc(live.tokens.cost ?? '?')} · maradék: ${esc(live.tokens.remaining ?? '?')}`);
    if (live.books.length) L.push(`Irodák: ${esc(live.books.join(', '))}`);
    for (const r of live.sample) {
      L.push('', `<b>${esc(r.venue)}</b> · ${esc(new Date(r.time).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' }))} · ${r.runners} futó`);
      for (const o of r.top) {
        const ew = o.best ? `${o.best.price} (${esc(o.best.bookmaker)}, ${o.best.places ?? '?'} hely, ${o.best.place_fraction ?? '?'})` : '–';
        const lay = `lay győz ${o.layWin?.price ?? '–'} · lay hely ${o.layPlace?.price ?? '–'}${o.layPlace?.places ? ` (${o.layPlace.places} hely)` : ''}`;
        L.push(`• ${esc(o.name)}: back ${ew} · ${lay}`);
      }
    }
  }
  return L.join('\n');
}

/** A próba futtatása. maxLiveCost: csak akkor kérünk valódi adatot, ha a hívás legfeljebb ennyi token. */
export async function runOddsRelayProbe({ key, notify, fetchFn = fetch, maxLiveCost = 5000 }) {
  try {
    const q = await call('/v2/odds/each-way?region=uk&sports=horse_racing&quote=true', key, fetchFn);
    if (!q.ok) return notify(formatProbe({ error: `A kulcs vagy a kérés hibás (HTTP ${q.status}): ${JSON.stringify(q.body ?? {}).slice(0, 300)}` }));
    const quote = { cost: q.body?.cost, remaining: q.body?.remaining };
    const e = await call('/v2/events?region=uk&sport=horse_racing', key, fetchFn);
    const list = Array.isArray(e.body?.data) ? e.body.data : Array.isArray(e.body) ? e.body : [];
    const events = { count: list.length, venues: [...new Set(list.map((x) => x.venue).filter(Boolean))] };
    let live = null;
    if (Number(quote.cost) <= maxLiveCost) {
      const r = await call('/v2/odds/each-way?region=uk&sports=horse_racing', key, fetchFn);
      const evs = Array.isArray(r.body?.data) ? r.body.data : Array.isArray(r.body) ? r.body : [];
      const sums = evs.map((ev) => summarizeRace(ev));
      live = { races: evs.length, tokens: r.tokens, books: [...new Set(sums.flatMap((s) => s.books))], sample: sums.slice(0, 2) };
    }
    return notify(formatProbe({ quote, events, live }));
  } catch (err) {
    return notify(formatProbe({ error: err.message }));
  }
}
