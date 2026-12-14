import { Buffer } from 'node:buffer';
import * as gamesRepository from '../repositories/games.repository.js';
import { ApiError } from '../utils/api-error.js';
import { gameNames } from '../utils/game-metadata.js';
import { pgnDateError } from '../utils/pgn-date.js';

const maxPgnBytes = 128 * 1024;
const maxMetadataLength = 255;
const maxGameId = 2147483647;
const tagPattern = /^\[[ \t]*([A-Za-z]+)[ \t]+"([^"\\\p{Cc}]+)"[ \t]*\](?=$|\s|\[)/u;
const results = ['1-0', '0-1', '1/2-1/2', '*'];

function validationError(message, details) {
  return new ApiError(400, 'VALIDATION_ERROR', message, details);
}

function readPgnTags(pgn) {
  const tags = new Map();
  let remaining = pgn.trimStart();

  while (remaining.startsWith('[')) {
    const match = tagPattern.exec(remaining);
    if (!match || !match[2].trim()) {
      throw validationError('Malformed PGN header tag.');
    }

    const [header, name, value] = match;
    if (tags.has(name)) {
      throw validationError('PGN tag names must be unique.');
    }
    tags.set(name, value);
    remaining = remaining.slice(header.length).trimStart();
  }

  return tags;
}

function validateGameInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw validationError('The request body must be a JSON object.');
  }

  const extraFields = Object.keys(input).filter((field) => field !== 'pgn');
  if (extraFields.length > 0) {
    const details = extraFields.map((field) => ({ field, message: 'Unexpected field.' }));
    throw validationError('The request contains unexpected fields.', details);
  }

  const { pgn } = input;
  if (typeof pgn !== 'string' || !pgn.trim()) {
    throw validationError('The pgn field must be a non-empty string.');
  }
  if (pgn.startsWith('\uFEFF') || pgn.includes('\0') || !pgn.isWellFormed()) {
    throw validationError('The PGN contains invalid characters.');
  }
  if (Buffer.byteLength(pgn, 'utf8') > maxPgnBytes) {
    throw validationError('The PGN exceeds the 128 KiB size limit.');
  }

  const tags = readPgnTags(pgn);
  for (const name of ['White', 'Black', 'Event']) {
    const value = tags.get(name);
    if (value && Array.from(value).length > maxMetadataLength) {
      throw validationError(`The ${name} tag must be at most ${maxMetadataLength} characters long.`);
    }
  }

  const date = tags.get('Date') ?? '????.??.??';
  const dateError = pgnDateError(date);
  if (dateError) {
    throw validationError('Invalid game date in the Date tag.', [{ field: 'Date', message: dateError }]);
  }
  const result = tags.get('Result') ?? '*';
  if (!results.includes(result)) {
    throw validationError('The Result tag must be 1-0, 0-1, 1/2-1/2, or *.');
  }

  return {
    pgn,
    ...gameNames({
      white: tags.get('White') ?? '?',
      black: tags.get('Black') ?? '?',
      event: tags.get('Event') ?? '?',
      whiteElo: tags.get('WhiteElo'),
      blackElo: tags.get('BlackElo'),
      broadcastUrl: tags.get('BroadcastURL') || tags.get('GameURL') || tags.get('Site'),
    }),
    date,
    result,
  };
}

function validatePositiveInteger(value, field, max) {
  const number = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : 0;
  if (number < 1 || number > max) {
    throw validationError(`The ${field} parameter must be an integer from 1 to ${max}.`);
  }
  return number;
}

function searchText(value, field) {
  if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed()) {
    throw validationError(`The ${field} parameter must be a string without invalid characters.`);
  }
  return value.trim();
}

function searchYear(value, field) {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || !/^[0-9]{1,4}$/.test(value)) {
    throw validationError(`The ${field} parameter must be an integer from 1 to 9999.`);
  }
  return String(validatePositiveInteger(value, field, 9999)).padStart(4, '0');
}

function requireGame(game) {
  if (!game) {
    throw new ApiError(404, 'GAME_NOT_FOUND', 'Game not found.');
  }
  return game;
}

export async function getGames(query) {
  const { page = '1', limit = '20', result, sort = 'added' } = query;
  if (typeof sort !== 'string' || !Object.hasOwn(gamesRepository.gameOrder, sort)) {
    throw validationError('Invalid sort order.');
  }
  const filters = Object.fromEntries(['player', 'white', 'black', 'event'].map((field) => [
    field, searchText(query[field] ?? '', field),
  ]));
  const yearFrom = searchYear(query.yearFrom, 'yearFrom');
  const yearTo = searchYear(query.yearTo, 'yearTo');
  if (yearFrom && yearTo && yearFrom > yearTo) {
    throw validationError('The start year must be the same as or earlier than the end year.');
  }
  if (result !== undefined && !results.includes(result)) {
    throw validationError('The result parameter must be 1-0, 0-1, 1/2-1/2, or *.');
  }

  const pageNumber = validatePositiveInteger(page, 'page', Number.MAX_SAFE_INTEGER);
  const pageSize = validatePositiveInteger(limit, 'limit', 100);
  const offset = (BigInt(pageNumber) - 1n) * BigInt(pageSize);
  const { items, total } = await gamesRepository.findGames({
    ...filters,
    yearFrom,
    yearTo,
    result,
    sort,
    limit: pageSize,
    offset,
  });
  return { items, total, page: pageNumber, limit: pageSize };
}

export async function getSuggestions({ field, q }) {
  if (!['player', 'white', 'black', 'event'].includes(field)) {
    throw validationError('Invalid suggestion field. Use player, white, black, or event.');
  }
  const prefix = searchText(q, 'q');
  const length = Array.from(prefix).length;
  if (length < 2 || length > maxMetadataLength) {
    throw validationError(`The suggestion prefix must be between 2 and ${maxMetadataLength} characters long.`);
  }
  return { items: await gamesRepository.findSuggestions(field === 'player' ? ['white', 'black'] : [field], prefix) };
}

export async function createGame(input) {
  return gamesRepository.createGame(validateGameInput(input));
}

export async function getGameById(value) {
  const id = validatePositiveInteger(value, 'id', maxGameId);
  return requireGame(await gamesRepository.findGameById(id));
}

export async function updateGame(value, input) {
  const id = validatePositiveInteger(value, 'id', maxGameId);
  return requireGame(await gamesRepository.updateGame(id, validateGameInput(input)));
}

export async function deleteGame(value) {
  const id = validatePositiveInteger(value, 'id', maxGameId);
  requireGame(await gamesRepository.deleteGame(id));
}
