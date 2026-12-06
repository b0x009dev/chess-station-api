import process from 'node:process';
import pool from '../src/config/db.js';

try {
  const { rows: [{ database }] } = await pool.query('SELECT current_database() AS database');
  if (process.argv[2] !== database) {
    throw new Error(`Укажите имя подключённой базы явно: npm run clear-db -- ${database}`);
  }
  await pool.query('TRUNCATE TABLE games, game_suggestions RESTART IDENTITY');
  console.log(`Таблица партий в базе ${database} очищена`);
} finally {
  await pool.end();
}
