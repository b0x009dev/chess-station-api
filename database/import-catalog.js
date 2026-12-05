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
DECLARE
  last_id bigint;
  first_id integer;
  row_count bigint;
BEGIN
  SELECT min(id), max(id), count(*) INTO first_id, last_id, row_count FROM games;
  IF row_count = 0 OR first_id <> 1 OR last_id <> row_count THEN
    RAISE EXCEPTION 'Файл должен содержать партии с последовательными идентификаторами от 1';
  END IF;
  EXECUTE format('ALTER TABLE games ALTER COLUMN id RESTART WITH %s', last_id + 1);
END $$;
ANALYZE games;
`;

execFileSync('psql', [
  '--no-psqlrc', '--no-password', '--single-transaction', '--set', 'ON_ERROR_STOP=1',
  '--host', process.env.PGHOST || '127.0.0.1', '--port', process.env.PGPORT || '5432',
  '--username', process.env.PGUSER || 'chess_station',
  '--dbname', database, '--file', '-',
], { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
