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
ALTER TABLE games DISABLE TRIGGER games_update_suggestions;
\\copy games (id, pgn, white, black, event, game_date, result) FROM '${path}' WITH (FORMAT csv, ENCODING 'UTF8')
ALTER TABLE games ENABLE TRIGGER games_update_suggestions;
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
  UPDATE catalog_size SET total = row_count WHERE singleton;
END $$;
SELECT rebuild_game_suggestions();
ANALYZE games;
`;

const connection = [
  '--no-psqlrc', '--no-password', '--set', 'ON_ERROR_STOP=1',
  '--host', process.env.PGHOST || '127.0.0.1', '--port', process.env.PGPORT || '5432',
  '--username', process.env.PGUSER || 'chess_station',
  '--dbname', database,
];

execFileSync('psql', [...connection, '--single-transaction', '--file', '-'], { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
try {
  execFileSync('psql', [...connection, '--command', 'VACUUM (ANALYZE) game_suggestions;'], { stdio: 'inherit' });
} catch {
  console.warn('Каталог импортирован. Обслуживание справочника подсказок завершилось ошибкой.');
}
