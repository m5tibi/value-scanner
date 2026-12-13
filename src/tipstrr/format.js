// Tipstrr-tippek privát üzenetei (magyarul, tizedesvesszővel).
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const c2 = (x) => (x == null ? '–' : Number(x).toFixed(2).replace('.', ','));
const hm = (t) => (t ? new Date(t).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '?');

export function marketHu(m, tip) {
  switch (m?.kind) {
    case 'btts': return `Mindkét csapat szerez gólt: ${m.side === 'yes' ? 'igen' : 'nem'}`;
    case '1x2': return m.team === 'draw' ? 'Döntetlen' : `${m.team} győzelem`;
    case 'dnb': return `${m.team} (döntetlennél visszajár)`;
    case 'total': return `${String(m.line).replace('.', ',')} gól ${m.side === 'over' ? 'felett' : 'alatt'}`;
    default: return tip?.marketText || '?';
  }
}

/** A szükséges előny: gólpiac és BTTS +5%, egyébként +3%. */
export const needEdge = (m) => (m?.kind === 'total' || m?.kind === 'btts' ? 0.05 : 0.03);

export function formatFootballTip(tip, fair) {
  const L = [`📥 <b>Tipstrr · ${esc(tip.tipster)}</b> ⚽`,
    `<code>${esc(tip.home)}</code> – <code>${esc(tip.away)}</code>${tip.league ? ` · ${esc(tip.league)}` : ''} · ${hm(tip.start)}`,
    `👉 <b>${esc(marketHu(tip.market, tip))}</b> · tipszter: ${c2(tip.odds)}${tip.book ? ` (${esc(tip.book)})` : ''}${tip.stake ? ` · tét ${esc(tip.stake)}` : ''}`];
  if (fair) {
    const fo = 1 / fair, min = fo * (1 + needEdge(tip.market));
    const ev = tip.odds ? tip.odds * fair - 1 : null;
    L.push(`Pinnacle-modell: fair <b>${c2(fo)}</b> · minimum <b>${c2(min)}</b>${ev != null ? ` · a tipszter oddsán ${ev >= 0 ? '+' : ''}${(ev * 100).toFixed(1).replace('.', ',')}%` : ''}`);
    L.push(tip.odds && tip.odds >= min ? '✅ A javasolt odds a minimum felett van – nézd meg, nálad mennyi.' : '⚠️ A javasolt odds a minimum alatt van – csak ennél magasabb oddson érdemes.');
  } else {
    L.push('<i>Ehhez a meccshez/piachoz nincs Pinnacle-modell (a value bot nem figyeli, vagy a piac nem számolható).</i>');
  }
  return L.join('\n');
}

export function formatHorseAck(tip) {
  return [`📥 <b>Tipstrr · ${esc(tip.tipster)}</b> 🏇`,
    `${esc(tip.venue)} · ${hm(tip.start)} · <code>${esc(tip.selection)}</code> (${esc(tip.betType)})`,
    `Tipszter: ${c2(tip.odds)}${tip.book ? ` (${esc(tip.book)})` : ''}${tip.stake ? ` · tét ${esc(tip.stake)}` : ''}`,
    '<i>A győztes és a Top 3 minimumát a futam előtt küldöm (a tőzsdei árakból).</i>'].join('\n');
}

/** items: [{ tip, res }] ahol res = horseMins(...) eredménye vagy null. */
export function formatHorseMins(items) {
  const L = ['🏇 <b>Tipstrr-lovak – minimumok</b>', '<i>Fair + 5%. Each way-nél: győztes és Top 3 külön, egyenlő téttel.</i>'];
  for (const { tip, res } of items) {
    L.push('', `<b>${esc(tip.venue)}</b> · ${hm(tip.start)} · <code>${esc(tip.selection)}</code> · tipszter ${c2(tip.odds)} (${esc(tip.betType)}) · ${esc(tip.tipster)}`);
    if (!res) L.push('• A futamot nem találom az adatban, vagy a mezőny hiányos (ilyenkor nem adok minimumot).');
    else if (!res.runner) L.push('• A lovat nem találom a futamban (visszaléphetett, vagy más a neve).');
    else {
      const ex = res.race.field >= 8 && res.runner.layPlace && Number(res.runner.layPlace.places) === 3 && Number(res.runner.layPlace.price) < res.minWin ? ` · tőzsde hely ${c2(res.runner.layPlace.price)}` : '';
      L.push(`• győz ≥ <b>${c2(res.minWin)}</b> · Top 3 ≥ <b>${c2(res.minTop3)}</b>${ex} · ${res.race.field} futó`);
      if (tip.odds && tip.odds < res.minWin) L.push('  ↳ ⚠️ A tipszter győztes-oddsa is a fair alatt van – a győztes rész most nem value.');
    }
  }
  return L.join('\n');
}
