import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { finished } from 'node:stream/promises';
import { gameNames } from '../src/utils/game-metadata.js';

const header = /^\[([a-zA-Z]+) "(.*)"\]$/;
const datePattern = /^(?:[0-9]{4}|\?{4})\.(?:[0-9]{2}|\?{2})\.(?:[0-9]{2}|\?{2})$/;
const resultPattern = / (1-0|0-1|1\/2-1\/2)$/;
const broadcast = {
  Source: 'https://database.lichess.org/#broadcasts',
  License: 'https://creativecommons.org/licenses/by-sa/4.0/',
  CatalogSource: 'Lichess Broadcasts',
  SourceNote: 'Main line only, headers normalized by ChessStation',
};
const mainEvents = /\b(?:world (?:chess )?championship|world (?:title|champion) match|candidates|olympiad|world cup|hastings|wijk aan zee|tata steel|dortmund|sinquefield|norway chess|biel)\b/;
const notablePlayers = new Set((
  'philidor labourdonnais mcdonnell anderssen morphy steinitz zukertort chigorin tarrasch lasker pillsbury ' +
  'rubinstein capablanca alekhine nimzowitsch marshall reti menchik euwe botvinnik bronstein smyslov tal ' +
  'petrosian spassky fischer karpov korchnoi kasparov timman ivanchuk anand kramnik topalov shirov svidler ' +
  'leko gelfand polgar xie gaprindashvili chiburdanidze kosteniuk ushenina stefanova carlsen aronian nakamura ' +
  'caruana so nepomniachtchi gukesh praggnanandhaa firouzja ding ju hou tan lei goryachkina lagno muzychuk'
).split(' '));

function fold(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function surname(name) {
  const parts = fold(name).match(/[\p{L}]+/gu) ?? [];
  return (name.includes(',') ? parts[0] : parts.at(-1)) ?? '';
}

function pgnText(value = '?') {
  return Array.from(value.replace(/["\\\p{Cc}]/gu, ' ').trim()).slice(0, 255).join('') || '?';
}

function priority(tags, white, black, event, curated) {
  if (curated) return 0;
  if (mainEvents.test(fold(event))) return 1;
  if (notablePlayers.has(surname(white)) || notablePlayers.has(surname(black))) return 2;

  const lowerRating = Math.min(Number(tags.WhiteElo), Number(tags.BlackElo));
  if (lowerRating >= 2400) return 3;
  if (lowerRating >= 2200) return 4;
  if (lowerRating >= 2000) return 5;
  return 6;
}

function catalogGame(tags, moves, curated) {
  const { Variant, FEN, SetUp } = tags;
  const result = resultPattern.exec(moves)?.[1];
  if (!result || tags.Result !== result || FEN || SetUp || (Variant && Variant !== 'Standard')) {
    return null;
  }
  const pgnNames = { white: pgnText(tags.White), black: pgnText(tags.Black), event: pgnText(tags.Event) };
  const broadcastUrl = tags.GameURL || tags.BroadcastURL;
  const { white, black, event } = gameNames({
    ...pgnNames,
    whiteElo: tags.WhiteElo,
    blackElo: tags.BlackElo,
    broadcastUrl: broadcastUrl || tags.Site,
  });
  if (!curated && (
    tags.WhiteTitle === 'BOT' || tags.BlackTitle === 'BOT' ||
    /\b(?:tcec|computer chess|engine tournament|titled arena|online|internet)\b/i.test(event)
  )) {
    return null;
  }
  const date = datePattern.test(tags.Date) ? tags.Date : '????.??.??';
  const source = curated ? tags : broadcast;
  const pgnTags = {
    Event: pgnNames.event, Site: pgnText(tags.Site), Date: date, Round: pgnText(tags.Round),
    White: pgnNames.white, Black: pgnNames.black, Result: result,
    Source: pgnText(source.Source), License: pgnText(source.License),
    CatalogSource: pgnText(source.CatalogSource), SourceNote: pgnText(source.SourceNote),
    ...(broadcastUrl && { BroadcastURL: pgnText(broadcastUrl) }),
    ...(tags.TimeControl && { TimeControl: pgnText(tags.TimeControl) }),
  };
  const headers = Object.entries(pgnTags).map(([name, value]) => `[${name} "${value}"]`).join('\n');
  const pgn = `${headers}\n\n${moves}\n`;
  if (Buffer.byteLength(pgn) > 128 * 1024) return null;

  const players = [white, black].map(fold);
  const movesKey = moves.replace(/\d+\.\s*/g, '');
  const key = createHash('sha256').update([...players, date, fold(event), pgnTags.Round, movesKey].join('\0')).digest('base64url');
  return {
    rank: priority(tags, white, black, event, curated), key,
    source: pgnTags.CatalogSource, row: [pgn, white, black, event, date, result],
  };
}

async function* readGames(path, curated) {
  const stream = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let tags = {};
  let moves = [];

  for await (const line of lines) {
    if (!line.trim()) continue;
    if (line.startsWith('[')) {
      if (moves.length) {
        yield catalogGame(tags, moves.join(' '), curated);
        tags = {};
        moves = [];
      }
      const match = header.exec(line);
      if (match) tags[match[1]] = match[2];
    } else {
      moves.push(line.trim());
    }
  }

  if (moves.length) yield catalogGame(tags, moves.join(' '), curated);
}

async function write(stream, value) {
  if (!stream.write(value)) await once(stream, 'drain');
}

async function* selectGames(tiers) {
  const seen = new Set();
  for (const [rank, path] of tiers.entries()) {
    const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of lines) {
      const [source, key, ...row] = JSON.parse(line);
      if (seen.has(key)) continue;
      seen.add(key);
      yield { source, rank, row };
    }
  }
}

const [broadcastFile, destination] = process.argv.slice(2);
if (!broadcastFile || !destination) {
  throw new Error('Укажите обработанный PGN Lichess Broadcasts и выходной CSV');
}

const output = resolve(destination);
const curated = [];
for (const name of ['demo-games', 'historical-games']) {
  const directory = new URL(`./data/${name}/`, import.meta.url);
  const files = (await readdir(directory)).filter((file) => file.endsWith('.pgn')).sort();
  curated.push(...files.map((file) => new URL(encodeURIComponent(file), directory)));
}
const input = [...curated.map((path) => [path, true]), [broadcastFile, false]];
const scratch = await mkdtemp(join(dirname(output), '.catalog-'));
const tiers = Array.from({ length: 7 }, (_, index) => join(scratch, `${index}.jsonl`));
const csv = join(scratch, 'catalog.csv');

const writers = tiers.map((path) => createWriteStream(path));
const tiersDone = Promise.all(writers.map((writer) => finished(writer)));
tiersDone.catch(() => {});

try {
  for (const [path, isCurated] of input) {
    for await (const game of readGames(path, isCurated)) {
      if (game) await write(writers[game.rank], `${JSON.stringify([game.source, game.key, ...game.row])}\n`);
    }
  }
  writers.forEach((writer) => writer.end());
  await tiersDone;

  const sources = {};
  const countByRank = tiers.map(() => 0);
  let total = 0;
  for await (const { source, rank } of selectGames(tiers)) {
    total += 1;
    sources[source] = (sources[source] ?? 0) + 1;
    countByRank[rank] += 1;
  }
  if (!total) throw new Error('В исходных файлах нет подходящих партий');

  const stream = createWriteStream(csv);
  const csvDone = finished(stream);
  csvDone.catch(() => {});
  try {
    let id = total;
    for await (const { row } of selectGames(tiers)) {
      await write(stream, `${id},${row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')}\n`);
      id -= 1;
    }
    stream.end();
    await csvDone;
    await link(csv, output);
    console.log(JSON.stringify({ total, sources, countByRank }, null, 2));
  } finally {
    stream.destroy();
    await csvDone.catch(() => {});
  }
} finally {
  writers.forEach((writer) => writer.destroy());
  await tiersDone.catch(() => {});
  for (const file of await readdir(scratch)) await unlink(join(scratch, file));
  await rmdir(scratch);
}
