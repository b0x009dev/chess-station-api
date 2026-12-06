import process from 'node:process';
import pool from '../src/config/db.js';
import { eventName, playerName } from '../src/utils/game-metadata.js';

const client = await pool.connect();
try {
  const { rows: [{ database }] } = await client.query('SELECT current_database() AS database');
  if (process.argv[2] !== database) {
    throw new Error(`Укажите имя базы в аргументе команды. Подключение установлено к ${database}.`);
  }
  await client.query('BEGIN');
  const { rows } = await client.query(
    `SELECT id, white, black, event FROM games
     WHERE white ~ '^\\s*,' OR black ~ '^\\s*,' OR event ~* '^Round [0-9.]+:\\s*,'
     ORDER BY id FOR UPDATE`,
  );
  let updated = 0;
  for (const game of rows) {
    const white = playerName(game.white);
    const black = playerName(game.black);
    const event = eventName(game.event);
    if (white !== game.white || black !== game.black || event !== game.event) {
      await client.query('UPDATE games SET white = $2, black = $3, event = $4 WHERE id = $1', [game.id, white, black, event]);
      updated += 1;
    }
  }
  await client.query('COMMIT');
  console.log(`Метаданные обновлены в ${updated} партиях базы ${database}.`);
} catch (error) {
  await client.query('ROLLBACK');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
