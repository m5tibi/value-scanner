// Tipstrr-értesítések (@TipstrrTipsBot) felismerése: lóverseny- és focitipp.
// A tipstrr az időpontokat brit idő (Europe/London) szerint írja.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Helyi (időzónás) dátum és idő → UTC Date. */
export function zonedToUtc(y, mo, d, h, mi, tz = 'Europe/London') {
  const guess = Date.UTC(y, mo, d, h, mi);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
  const asLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess - (asLocal - guess));
}

function dateFrom(text, now) {
  const m = text.match(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+(\d{1,2})\s+([a-z]+)(?:\s+(\d{1,2}):(\d{2}))?/i);
  if (!m) return null;
  const mo = MONTHS.indexOf(m[2].toLowerCase());
  if (mo < 0) return null;
  let y = now.getUTCFullYear();
  if (Date.UTC(y, mo, +m[1]) < now.getTime() - 180 * 864e5) y++;
  if (Date.UTC(y, mo, +m[1]) > now.getTime() + 180 * 864e5) y--;
  return { y, mo, d: +m[1], h: m[3] != null ? +m[3] : null, mi: m[4] != null ? +m[4] : null };
}

/** Focipiac értelmezése: btts / 1x2 / dnb / total; ismeretlen esetén kind: 'other'. */
export function parseMarket(line) {
  const s = String(line ?? '').trim();
  let m;
  if ((m = s.match(/both teams to score\s*-\s*(yes|no)/i))) return { kind: 'btts', side: m[1].toLowerCase() };
  if ((m = s.match(/draw no bet\s*-\s*(.+)$/i))) return { kind: 'dnb', team: m[1].trim() };
  if ((m = s.match(/(?:match winner|match result|full[- ]time result|1x2|match odds)\s*-\s*(.+)$/i))) {
    return /^(draw|x)$/i.test(m[1].trim()) ? { kind: '1x2', team: 'draw' } : { kind: '1x2', team: m[1].trim() };
  }
  if ((m = s.match(/(?:over\/under|total goals|goals)\s*([\d.]+)?\s*-\s*(over|under)\s*([\d.]+)?/i))) {
    const line2 = Number(m[1] ?? m[3]);
    if (line2 > 0) return { kind: 'total', side: m[2].toLowerCase(), line: line2 };
  }
  return { kind: 'other', raw: s };
}

export function parseTipstrr(text, now = new Date()) {
  const t = String(text ?? '').replace(/\r/g, '');
  if (!/NEW TIP ALERT/i.test(t)) return null;
  const lines = t.split('\n').map((s) => s.trim()).filter(Boolean);
  const tl = lines.find((l) => /^(🏇|⚽)/u.test(l));
  if (!tl) return null;
  const kind = tl.startsWith('🏇') ? 'horse' : 'football';
  const tipster = tl.replace(/[🏇⚽]/gu, '').trim();
  const oddsM = t.match(/(\d+(?:\.\d+)?)\s+with\s+([^\n\[]+)/i);
  const stakeM = t.match(/Stake:\s*([\d.]+\s*\/\s*\d+)/i);
  const base = { kind, tipster, odds: oddsM ? Number(oddsM[1]) : null, book: oddsM ? oddsM[2].trim() : null, stake: stakeM ? stakeM[1].replace(/\s/g, '') : null };
  const dt = dateFrom(t, now);
  if (kind === 'horse') {
    const idx = lines.findIndex((l) => /^\d{1,2}:\d{2}\s+\S/.test(l));
    if (idx < 0 || !dt) return null;
    const [, hh, mm, venue] = lines[idx].match(/^(\d{1,2}):(\d{2})\s+(.+)$/);
    const sel = lines[idx + 1] ?? '';
    const sm = sel.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    return { ...base, venue: venue.trim(), start: zonedToUtc(dt.y, dt.mo, dt.d, +hh, +mm), selection: (sm ? sm[1] : sel).trim(), betType: sm ? sm[2].trim() : 'Win' };
  }
  const mi = lines.findIndex((l) => /\s+v\s+/.test(l) && !/^\[/.test(l));
  if (mi < 0) return null;
  const [home, away] = lines[mi].split(/\s+v\s+/).map((s) => s.trim());
  const dIdx = lines.findIndex((l) => /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(l));
  const marketLine = lines.slice(Math.max(mi, dIdx) + 1).find((l) => / - /.test(l) && !/^Stake/i.test(l)) ?? '';
  return {
    ...base, home, away, league: lines[mi + 1] && mi + 1 !== dIdx ? lines[mi + 1] : null,
    start: dt && dt.h != null ? zonedToUtc(dt.y, dt.mo, dt.d, dt.h, dt.mi) : null,
    marketText: marketLine, market: parseMarket(marketLine),
  };
}
