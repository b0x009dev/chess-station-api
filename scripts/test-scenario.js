import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { request } from './api.js';

const marker = randomUUID();
const createdIds = new Set();

function suggestions(field, q) {
  return request(`/games/suggestions?${new URLSearchParams({ field, q })}`, 200);
}

async function createGame(white, black) {
  const pgn = `[White "${white}"]\n[Black "${black}"]\n\n1. e4 e5 *`;
  const game = await request('/games', 201, 'POST', { pgn });
  assert(Number.isInteger(game.id) && game.id > 0, 'The API returned an invalid game ID.');
  createdIds.add(game.id);
  assert.equal(game.pgn, pgn, 'Creating the game changed its PGN.');
  assert.equal(game.createdAt, game.updatedAt, 'A new game has different creation and update timestamps.');
  return game;
}

try {
  const first = await createGame(`Polgár %_${marker}`, 'Rubinstein');
  const second = await createGame('Capablanca', `Étienne Bacrot ${marker}`);
  assert.deepEqual(await suggestions('player', first.white.toUpperCase()), { items: [first.white] });
  assert.deepEqual(await suggestions('black', first.white), { items: [] });
  assert.deepEqual(await suggestions('black', second.black), { items: [second.black] });
  const gamePath = `/games/${first.id}`;
  assert.deepEqual(await request(gamePath, 200), first, 'The retrieved game differs from the created game.');

  const filter = `/games?limit=1&player=${marker}`;
  const firstPage = await request(filter, 200);
  const secondPage = await request(`${filter}&page=2`, 200);
  assert.equal(firstPage.total, 2, 'Expected two matching test games.');
  assert.equal(secondPage.total, 2, 'The total number of matches changed between pages.');
  assert.deepEqual(firstPage.items.map((game) => game.id), [second.id], 'The first page contains the wrong game.');
  assert.deepEqual(secondPage.items.map((game) => game.id), [first.id], 'The second page contains the wrong game.');
  assert(!Object.hasOwn(firstPage.items[0], 'pgn'), 'The list response contains the full PGN.');
  const emptyPage = await request(`${filter}&page=3`, 200);
  assert.deepEqual(emptyPage, { items: [], total: 2, page: 3, limit: 1 });

  const player = encodeURIComponent(` POLGÁR %_${marker} `);
  const matches = await request(`/games?player=${player}`, 200);
  assert.deepEqual(matches.items.map((game) => game.id), [first.id], 'Searching by White returned the wrong game.');
  const black = encodeURIComponent(`ÉTIENNE BACROT ${marker}`);
  const blackMatches = await request(`/games?player=${black}`, 200);
  assert.deepEqual(blackMatches.items.map((game) => game.id), [second.id], 'Searching by Black returned the wrong game.');

  const unchanged = await request(gamePath, 200, 'PUT', { pgn: first.pgn });
  assert.deepEqual(unchanged, first, 'Repeating PUT with the same PGN changed the game.');
  const event = `API scenario ${marker}`;
  const pgn = `[Event "${event}"]\n[Date "????.02.29"]\n${first.pgn}`;
  const updated = await request(gamePath, 200, 'PUT', { pgn });
  assert.equal(updated.pgn, pgn, 'The updated PGN was not saved.');
  assert.equal(updated.event, event, 'The event was not updated.');
  assert.equal(updated.date, '????.02.29', 'The partial date was not preserved.');
  assert.deepEqual(await suggestions('event', event), { items: [event] });
  assert.equal(updated.createdAt, first.createdAt, 'Updating the game changed its creation timestamp.');
  assert(updated.updatedAt > first.updatedAt, 'The update timestamp did not advance.');

  for (const date of ['2026', '0206.04.11', '2024.00.19', '2024.04.31', '2023.02.29']) {
    const invalid = await request(gamePath, 400, 'PUT', { pgn: `[Date "${date}"]\n\n1. e4 *` });
    assert.equal(invalid.code, 'VALIDATION_ERROR');
    assert.equal(invalid.details[0].field, 'Date');
  }
  assert.deepEqual(await request(gamePath, 200), updated, 'The invalid PUT changed the stored game.');

  await request(gamePath, 204, 'DELETE');
  createdIds.delete(first.id);
  assert.deepEqual(await suggestions('white', first.white), { items: [] });
  assert.deepEqual(await suggestions('event', event), { items: [] });
  const missing = await request(gamePath, 404);
  assert.equal(missing.code, 'GAME_NOT_FOUND');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  for (const id of createdIds) {
    try {
      await request(`/games/${id}`, 204, 'DELETE');
    } catch (error) {
      console.error(`Could not delete test game ${id}. ${error.message}`);
      process.exitCode = 1;
    }
  }
}

if (!process.exitCode) {
  console.log('API scenario passed. Test games removed.');
}
