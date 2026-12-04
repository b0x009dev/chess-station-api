import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { finished } from 'node:stream/promises';

const catalogSize = 1_000_000;
const header = /^\[([a-zA-Z]+) "(.*)"\]$/;
const datePattern = /^(?:[0-9]{4}|\?{4})\.(?:[0-9]{2}|\?{2})\.(?:[0-9]{2}|\?{2})$/;
const resultPattern = / (1-0|0-1|1\/2-1\/2)$/;
const mainEvents = /\b(?:world (?:chess )?championship|world (?:title|champion) match|candidates|interzonal|olympiad|world cup|hastings|wijk aan zee|tata steel|linares|dortmund|sinquefield|norway chess|biel|tal memorial|zurich 1953|carlsbad|karlsbad|milan 1975)\b/;
const historicalEvents = new Map([
  ['1851', /\blondon\b/], ['1883', /\blondon\b/], ['1914', /\b(?:st\.? )?petersburg\b/],
  ['1924', /\bnew york\b/], ['1927', /\bnew york\b/], ['1935', /\bmoscow\b/],
  ['1936', /\b(?:moscow|nottingham)\b/], ['1938', /\bavro\b/], ['1953', /\b(?:zurich|neuhausen)\b/],
]);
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

function priority(tags, white, black, event, source) {
  if (source === 'ChessStation demo') return 0;
  const year = (/^[0-9]{4}/.test(tags.EventDate) ? tags.EventDate : tags.Date)?.slice(0, 4);
  const historic = historicalEvents.get(year);
  if (mainEvents.test(fold(event)) || historic?.test(fold(`${event} ${tags.Site ?? ''}`))) return 1;
  if (notablePlayers.has(surname(white)) || notablePlayers.has(surname(black))) return 2;

  const lowerRating = Math.min(Number(tags.WhiteElo), Number(tags.BlackElo));
  if (lowerRating >= 2400) return 3;
  if (lowerRating >= 2200) return 4;
  if (lowerRating >= 2000) return 5;
  return 6;
}

function catalogGame(tags, moves, source) {
  const { Variant, FEN, SetUp } = tags;
  const result = resultPattern.exec(moves)?.[1];
  if (!result || tags.Result !== result || FEN || SetUp || (Variant && Variant !== 'Standard')) {
    return null;
  }
  const event = pgnText(tags.Event);
  if (source !== 'ChessStation demo' && (
    tags.WhiteTitle === 'BOT' || tags.BlackTitle === 'BOT' ||
    /\b(?:tcec|computer chess|engine tournament|titled arena|online|internet)\b/i.test(event)
  )) {
    return null;
  }
  const white = pgnText(tags.White);
  const black = pgnText(tags.Black);
  const date = datePattern.test(tags.Date) ? tags.Date : '????.??.??';
  const pgnTags = {
    Event: event, Site: pgnText(tags.Site), Date: date, Round: pgnText(tags.Round),
    White: white, Black: black, Result: result,
    ...(tags.Source && { Source: pgnText(tags.Source) }), CatalogSource: source,
  };
  const headers = Object.entries(pgnTags).map(([name, value]) => `[${name} "${value}"]`).join('\n');
  const pgn = `${headers}\n\n${moves}\n`;
  if (Buffer.byteLength(pgn) > 128 * 1024) return null;

  const players = [white, black].map((name) => surname(name) || fold(name));
  const movesKey = moves.replace(/\d+\.\s*/g, '');
  const key = createHash('sha256').update([...players, date.slice(0, 4), movesKey].join('\0')).digest('base64url');
  return { rank: priority(tags, white, black, event, source), key, row: [pgn, white, black, event, date, result] };
}

async function* readGames(path, source) {
  const stream = createReadStream(path, { encoding: 'latin1' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const legacy = new TextDecoder('windows-1252');
  let tags = {};
  let moves = [];

  for await (const line of lines) {
    if (!line.trim()) continue;
    if (line.startsWith('[')) {
      if (moves.length) {
        yield catalogGame(tags, moves.join(' '), source);
        tags = {};
        moves = [];
      }
      const match = header.exec(line);
      if (match) {
        const bytes = Buffer.from(match[2], 'latin1');
        try {
          tags[match[1]] = utf8.decode(bytes);
        } catch (error) {
          if (source !== 'Figshare Chess Database') throw error;
          tags[match[1]] = legacy.decode(bytes);
        }
      }
    } else {
      moves.push(line.trim());
    }
  }

  if (moves.length) yield catalogGame(tags, moves.join(' '), source);
}

async function write(stream, value) {
  if (!stream.write(value)) await once(stream, 'drain');
}

const [history, broadcast, destination] = process.argv.slice(2);
if (!history || !broadcast || !destination) {
  throw new Error('Укажите обработанные исторический и современный PGN, затем выходной CSV');
}

const output = resolve(destination);
const scratch = await mkdtemp(join(dirname(output), '.catalog-'));
const tiers = Array.from({ length: 7 }, (_, index) => join(scratch, `${index}.jsonl`));
const csv = join(scratch, 'catalog.csv');
const demoDirectory = new URL('./data/demo-games/', import.meta.url);
const demo = (await readdir(demoDirectory)).filter((name) => name.endsWith('.pgn')).sort();
const input = [
  ...demo.map((name) => [new URL(encodeURIComponent(name), demoDirectory), 'ChessStation demo']),
  [history, 'Figshare Chess Database'],
  [broadcast, 'Lichess Broadcasts'],
];

const writers = tiers.map((path) => createWriteStream(path));
const tiersDone = Promise.all(writers.map((writer) => finished(writer)));
tiersDone.catch(() => {});

try {
  for (const [path, source] of input) {
    for await (const game of readGames(path, source)) {
      if (game) await write(writers[game.rank], `${JSON.stringify([source, game.key, ...game.row])}\n`);
    }
  }
  writers.forEach((writer) => writer.end());
  await tiersDone;

  const stream = createWriteStream(csv);
  const csvDone = finished(stream);
  csvDone.catch(() => {});
  try {
    const seen = new Set();
    const sources = {};
    const countByRank = [];
    for (const path of tiers) {
      const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
      const before = seen.size;
      for await (const line of lines) {
        const [source, key, ...row] = JSON.parse(line);
        if (seen.has(key)) continue;
        const id = catalogSize - seen.size;
        seen.add(key);
        sources[source] = (sources[source] ?? 0) + 1;
        await write(stream, `${id},${row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')}\n`);
        if (seen.size === catalogSize) break;
      }
      countByRank.push(seen.size - before);
      if (seen.size === catalogSize) break;
    }
    if (seen.size !== catalogSize) throw new Error(`Подготовлено ${seen.size} партий из ${catalogSize}`);
    stream.end();
    await csvDone;
    await link(csv, output);
    console.log(JSON.stringify({ total: seen.size, sources, countByRank }, null, 2));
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
