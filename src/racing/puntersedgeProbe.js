// Egyszeri PuntersEdge-próba (brit és ír lóverseny, ingyenes kulcs): a következő futamok,
// irodánkénti győztes és helyezési ár. Az eredmény a privát csatornába megy, egyszer fut
// (value_bot_state: puntersedge_probe_v1), csak ha a PUNTERSEDGE_API_KEY be van állítva.

const BASE = 'https://api.puntersedge.online/v1';
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/** Egy futó irodánkénti árai: bármelyik mező, ami win_price-t tartalmazó objektumok tömbje. */
export function runnerLegs(runner) {
  for (const v of Object.values(runner ?? {})) {
    if (Array.isArray(v) && v.some((x) => x && typeof x === 'object' && 'win_price' in x)) return v;
  }
  return [];
}

export function racesOf(body) {
  if (Array.isArray(body)) return body;
  for (const k of ['races', 'data', 'results', 'items']) if (Array.isArray(body?.[k])) return body[k];
  return [];
}

export function summarizeRace(race, maxRunners = 4) {
  const runners = (race.runners ?? []).map((r) => {
    const legs = runnerLegs(r).filter((l) => Number(l.win_price) > 1);
    const best = legs.reduce((a, b) => (!a || Number(b.win_price) > Number(a.win_price) ? b : a), null);
    const place = legs.map((l) => Number(l.place_price)).filter((x) => x > 1);
    return { name: r.name, legs: legs.length, best, place: place.length ? Math.max(...place) : null };
  }).sort((a, b) => (Number(a.best?.win_price) || 999) - (Number(b.best?.win_price) || 999));
  const books = [...new Set((race.runners ?? []).flatMap((r) => runnerLegs(r).map((l) => l.key)))];
  return { venue: race.venue, time: race.start_time, placesPaid: race.places_paid, runners: runners.length, books, top: runners.slice(0, maxRunners) };
}

export function formatProbe({ races, headers, error, keys }) {
  const L = ['🏇 <b>PuntersEdge-próba (brit/ír lóverseny)</b>', ''];
  if (error) return [...L, `❌ ${esc(error)}`].join('\n');
  const sums = races.map((r) => summarizeRace(r));
  L.push(`Következő futamok: <b>${races.length}</b> · pályák: ${esc([...new Set(sums.map((s) => s.venue))].join(', ') || '–')}`);
  const books = [...new Set(sums.flatMap((s) => s.books))];
  L.push(`Irodák: ${esc(books.join(', ') || '–')}`);
  if (headers) L.push(`Keret (fejlécek): ${esc(headers)}`);
  if (keys) L.push(`<i>Futó mezői: ${esc(keys)}</i>`);
  for (const s of sums.slice(0, 2)) {
    L.push('', `<b>${esc(s.venue)}</b> · ${esc(s.time ? new Date(s.time).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' }) : '?')} · ${s.runners} futó · fizetett helyek: ${esc(s.placesPaid ?? '?')}`);
    for (const o of s.top) L.push(`• ${esc(o.name)}: győz legjobb ${o.best ? `${o.best.win_price} (${esc(o.best.key)})` : '–'} · hely legjobb ${o.place ?? '–'} · ${o.legs} iroda`);
  }
  return L.join('\n');
}

export async function runPuntersEdgeProbe({ key, notify, fetchFn = fetch }) {
  try {
    const r = await fetchFn(`${BASE}/racing/next-to-go?country=GB,IE&category=horse&num_races=10`, { headers: { 'X-API-Key': key } });
    let body = null;
    try { body = await r.json(); } catch { /* nem JSON */ }
    if (!r.ok) return notify(formatProbe({ error: `HTTP ${r.status}: ${JSON.stringify(body ?? {}).slice(0, 300)}` }));
    const hdr = [];
    r.headers?.forEach?.((v, k) => { if (/limit|remaining|quota|credit|reset/i.test(k)) hdr.push(`${k}=${v}`); });
    const races = racesOf(body);
    const keys = races[0]?.runners?.[0] ? Object.keys(races[0].runners[0]).join(', ') : null;
    return notify(formatProbe({ races, headers: hdr.join(' · ') || null, keys }));
  } catch (err) {
    return notify(formatProbe({ error: err.message }));
  }
}
