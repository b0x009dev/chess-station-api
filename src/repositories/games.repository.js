import pool from '../config/db.js';

const summaryColumns = `
  id, white, black, event, game_date AS date, result,
  created_at AS "createdAt", updated_at AS "updatedAt"
`;
const gameColumns = `${summaryColumns}, pgn`;

const textOrder = (column, direction) =>
  `lower(NULLIF(NULLIF(btrim(${column}), ''), '?') COLLATE "und-x-icu") ${direction} NULLS LAST, id DESC`;

export const gameOrder = {
  added: '"createdAt" DESC, id DESC',
  'added-asc': '"createdAt" ASC, id ASC',
  'date-desc': `(CASE WHEN left(date, 4) <> '????' THEN replace(date, '?', '/') END) COLLATE "C" DESC NULLS LAST, id DESC`,
  'date-asc': `(CASE WHEN left(date, 4) <> '????' THEN replace(date, '?', ':') END) COLLATE "C" ASC NULLS LAST, id DESC`,
  'white-asc': textOrder('white', 'ASC'),
  'white-desc': textOrder('white', 'DESC'),
  'black-asc': textOrder('black', 'ASC'),
  'black-desc': textOrder('black', 'DESC'),
  'event-asc': textOrder('event', 'ASC'),
  'event-desc': textOrder('event', 'DESC'),
};

export async function findGames({ player, white, black, event, yearFrom, yearTo, result, sort, limit, offset }) {
  const params = [limit, offset.toString()];
  const conditions = [];
  const bind = (value) => `$${params.push(value)}`;
  const contains = (column, value) =>
    `strpos(lower(${column} COLLATE "und-x-icu"), lower(${value}::text COLLATE "und-x-icu")) > 0`;

  if (result) {
    conditions.push(`result = ${bind(result)}`);
  }
  if (yearFrom || yearTo) {
    conditions.push(`left(game_date, 4) COLLATE "C" BETWEEN ${bind(yearFrom ?? '0001')} AND ${bind(yearTo ?? '9999')}`);
  }
  for (const [column, fragment] of Object.entries({ white, black, event })) {
    if (fragment) {
      conditions.push(contains(column, bind(fragment)));
    }
  }
  if (player) {
    const fragment = bind(player);
    conditions.push(`(${contains('white', fragment)} OR ${contains('black', fragment)})`);
  }
  const fragments = new Set([player, white, black, event]);
  let usesTrigrams = false;
  for (const fragment of fragments) {
    if (fragment && /[\p{L}\p{N}]{3}/u.test(fragment)) {
      usesTrigrams = true;
      const pattern = bind(`%${fragment.replace(/[\\%_]/g, '\\$&')}%`);
      conditions.push(`lower((white || chr(9) || black || chr(9) || event) COLLATE "und-x-icu") LIKE lower(${pattern}::text COLLATE "und-x-icu")`);
    }
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const shortSearch = !usesTrigrams && Array.from(fragments).some((fragment) => fragment && Array.from(fragment).length <= 2);
  const materialization = conditions.length && !shortSearch ? 'MATERIALIZED' : 'NOT MATERIALIZED';
  const count = conditions.length
    ? 'SELECT count(*)::integer AS total FROM matching_games'
    : 'SELECT total FROM catalog_size';
  const order = gameOrder[sort];
  const { rows } = await pool.query(
    `WITH matching_games AS ${materialization} (
       SELECT ${summaryColumns}
       FROM games
       ${where}
     )
     SELECT game_page.*, totals.total
     FROM (${count}) AS totals
     LEFT JOIN LATERAL (
       SELECT * FROM matching_games
       WHERE $2::bigint < totals.total
       ORDER BY ${order}
       LIMIT $1 OFFSET $2
     ) AS game_page ON TRUE
     ORDER BY ${order}`,
    params,
  );

  const { total } = rows[0];
  const items = rows[0].id === null ? [] : rows;
  for (const item of items) {
    delete item.total;
  }
  return { items, total };
}

export async function findSuggestions(fields, prefix) {
  const { rows } = await pool.query(
    `SELECT (array_agg(value ORDER BY occurrences DESC, value))[1] AS value
     FROM game_suggestions
     WHERE field = ANY($1::text[]) AND search_key ^@ (lower($2::text COLLATE "und-x-icu") COLLATE "C")
     GROUP BY search_key
     ORDER BY (search_key = (lower($2::text COLLATE "und-x-icu") COLLATE "C")) DESC, sum(occurrences) DESC, search_key
     LIMIT 8`,
    [fields, prefix],
  );
  return rows.map(({ value }) => value);
}

export async function createGame({ pgn, white, black, event, date, result }) {
  const { rows } = await pool.query(
    `INSERT INTO games (pgn, white, black, event, game_date, result)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${gameColumns}`,
    [pgn, white, black, event, date, result],
  );
  return rows[0];
}

export async function findGameById(id) {
  const { rows } = await pool.query(
    `SELECT ${gameColumns} FROM games WHERE id = $1`,
    [id],
  );
  return rows[0];
}

export async function updateGame(id, { pgn, white, black, event, date, result }) {
  const { rows } = await pool.query(
    `UPDATE games
     SET pgn = $2, white = $3, black = $4, event = $5, game_date = $6, result = $7,
         updated_at = CASE WHEN pgn <> $2 THEN clock_timestamp() ELSE updated_at END
     WHERE id = $1
     RETURNING ${gameColumns}`,
    [id, pgn, white, black, event, date, result],
  );
  return rows[0];
}

export async function deleteGame(id) {
  const { rows } = await pool.query('DELETE FROM games WHERE id = $1 RETURNING id', [id]);
  return rows[0];
}
