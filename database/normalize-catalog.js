import process from 'node:process';
import pool from '../src/config/db.js';
import { gameNames } from '../src/utils/game-metadata.js';

const nameCandidate = String.raw`^([[:space:],.*(?_—–-]|[0-9]{1,4}([.]| +[[:alpha:]]))|�`;

const client = await pool.connect();
try {
  const { rows: [{ database }] } = await client.query('SELECT current_database() AS database');
  if (process.argv[2] !== database) {
    throw new Error(`Укажите имя базы в аргументе команды. Подключение установлено к ${database}.`);
  }
  await client.query('BEGIN');
  const { rows } = await client.query(
    `SELECT id, white, black, event, pgn FROM games
     WHERE (white <> '?' AND white ~ $1) OR (black <> '?' AND black ~ $1)
        OR (event = 'Survey' AND (white LIKE 'CBM %' OR black LIKE 'CBM %'))
        OR event ~* '^Round [0-9.]+:\\s*,'
     ORDER BY id FOR UPDATE`,
    [nameCandidate],
  );
  let updated = 0;
  for (const game of rows) {
    const tags = new Map([...game.pgn.trimStart().split(/\r?\n\s*\r?\n/, 1)[0].matchAll(
      /\[(WhiteElo|BlackElo|BroadcastURL|GameURL|Site)\s+"([^"]+)"\s*\]/gu,
    )].map(([, name, value]) => [name, value]));
    const { white, black, event } = gameNames({
      ...game,
      whiteElo: tags.get('WhiteElo'),
      blackElo: tags.get('BlackElo'),
      broadcastUrl: tags.get('BroadcastURL') || tags.get('GameURL') || tags.get('Site'),
    });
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
