import process from 'node:process';
import pool from '../src/config/db.js';

try {
  const { rows: [{ database }] } = await pool.query('SELECT current_database() AS database');
  if (process.argv[2] !== database) {
    throw new Error(`Confirm the database name: npm run clear-db -- ${database}`);
  }
  await pool.query('TRUNCATE TABLE games RESTART IDENTITY');
  console.log(`Cleared the game table in ${database}.`);
} finally {
  await pool.end();
}
