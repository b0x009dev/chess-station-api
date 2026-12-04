import { execFileSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';

const [file] = process.argv.slice(2);
if (!file || !(await stat(file)).isFile()) {
  throw new Error('Укажите CSV-файл, подготовленный командой prepare:catalog');
}

const database = process.env.PGDATABASE || 'chess_station_catalog';
const path = resolve(file).replaceAll('\\', '/').replaceAll("'", "''");
if (/[\r\n]/.test(path)) throw new Error('Путь к CSV должен занимать одну строку');
const sql = `
LOCK TABLE games IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM games) THEN
    RAISE EXCEPTION 'Импорт выполняется только в пустую таблицу games';
  END IF;
END $$;
\\copy games (id, pgn, white, black, event, game_date, result) FROM '${path}' WITH (FORMAT csv, ENCODING 'UTF8')
DO $$
BEGIN
  IF (SELECT count(*) = 1000000 AND min(id) = 1 AND max(id) = 1000000 FROM games) IS NOT TRUE THEN
    RAISE EXCEPTION 'Файл должен содержать 1000000 партий с идентификаторами от 1 до 1000000';
  END IF;
END $$;
ALTER TABLE games ALTER COLUMN id RESTART WITH 1000001;
ANALYZE games;
`;

execFileSync('psql', [
  '--no-psqlrc', '--no-password', '--single-transaction', '--set', 'ON_ERROR_STOP=1',
  '--host', process.env.PGHOST || '127.0.0.1', '--port', process.env.PGPORT || '5432',
  '--username', process.env.PGUSER || 'chess_station',
  '--dbname', database, '--file', '-',
], { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
