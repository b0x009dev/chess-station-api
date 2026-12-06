import { readFile } from 'node:fs/promises';
import pool from '../src/config/db.js';

try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);
  await pool.query('VACUUM (ANALYZE) game_suggestions');
  console.log('Таблица партий инициализирована');
} finally {
  await pool.end();
}
