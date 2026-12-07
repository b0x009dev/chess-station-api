const ratingBroadcasts = new Set([
  '1000gm-new-york-summer--gm-a',
  '1000gm-new-york-summer--im-c',
  '10th-annual-new-york-state-girls-championship-2026',
  '12th-magnus-league-session-2',
  '12th-magnus-league-session-3',
  '2025-new-york-state-scholastic-chess-championships--k-8',
  '58th-annual-new-york-state-high-school-championship-2026',
]);

const verifiedNames = new Map([
  ['Stockholm GP 2024', new Map([
    ['?dman, Daniel', 'Ödman, Daniel'],
    ['?hlund, Anders', 'Öhlund, Anders'],
  ])],
  ['GoAudit Open 2021', new Map([
    ['�stergaard, Jens', 'Østergaard, Jens'],
  ])],
  ['ccc23gm', new Map([
    ['FM Daniel Vesterb�k Pedersen', 'FM Daniel Vesterbæk Pedersen'],
  ])],
  ['Oscar Romero Open Hoorns Kampioenschap 2025', new Map([
    ['Liempt, Micha�l van', 'Liempt, Michaël van'],
  ])],
]);

function playerName(value, rating, broadcast, event) {
  const name = value.trim().replace(/^(?:(?:\.|\(\))\s*)?,\s*(?=\p{L})/u, '');
  if (!name || /^[?*.,()_\p{Pd}\s]+$/u.test(name)) return '?';

  const verifiedName = verifiedNames.get(event)?.get(name);
  if (verifiedName) return verifiedName;
  if (event === 'Pall Mall FIDE Congress 4th-6th September 2026 - Open' &&
      name === '*Barreto Mota, Joao Vitor') return name.slice(1);
  if (event === 'Survey' && /^(?:CBM \d+|\d+\.\s*(?:[a-h1-8]|\uFFFD))/u.test(name)) return '?';

  if (broadcast === '11th-pontevedra-open') {
    if (name === '(B) Pablo, Barragan) Arnaza') return 'Barragan Arriaza, Pablo';
    const amateur = /^\(B\) ([^,]+), (?:WFM )?(.+)$/u.exec(name);
    if (amateur) return `${amateur[2]}, ${amateur[1]}`;
  }

  if (broadcast === 'bundesliga-2122' || broadcast === 'german-team-cup-finals') {
    return name.replace(/^[1-8] (?=\p{L}[^,]*, .+ \([A-Z]{3}\)$)/u, '');
  }

  const prefix = /^(\d{3,4}) +(?=\p{L})/u.exec(name);
  if (prefix && (prefix[1] === rating || ratingBroadcasts.has(broadcast))) {
    return name.slice(prefix[0].length);
  }

  return name;
}

export function gameNames({ white, black, event, whiteElo, blackElo, broadcastUrl }) {
  const broadcast = /^https:\/\/lichess\.org\/broadcast\/([^/]+)\//.exec(broadcastUrl)?.[1];
  let whiteName = playerName(white, whiteElo, broadcast, event);
  const blackName = playerName(black, blackElo, broadcast, event);
  if (whiteName === '?' && blackName === 'Nepomniachtchi, Ian' &&
      event === 'Round 1: Magnus Carlsen - Ian Nepomniachtchi' &&
      broadcast === 'sinquefield-cup--grand-chess-tour-2022') {
    whiteName = 'Carlsen, Magnus';
  }

  const round = /^(Round [0-9.]+:)\s*(.*)$/iu.exec(event);
  let eventName = event.replace(/^(Round [0-9.]+:)\s*,\s*(?=\p{L})/iu, '$1 ');
  if (round?.[2] === `${white} - ${black}` && whiteName !== '?' && blackName !== '?' &&
      (whiteName !== white || blackName !== black)) {
    eventName = `${round[1]} ${whiteName} - ${blackName}`;
  }

  return { white: whiteName, black: blackName, event: eventName };
}
