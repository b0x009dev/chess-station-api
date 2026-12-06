BEGIN;

CREATE TABLE IF NOT EXISTS games (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pgn text NOT NULL,
  white text NOT NULL,
  black text NOT NULL,
  event text NOT NULL,
  game_date text NOT NULL,
  result text NOT NULL CHECK (result IN ('1-0', '0-1', '1/2-1/2', '*')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS games_created_at_id_idx
  ON games (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS games_date_desc_id_idx
  ON games ((CASE WHEN left(game_date, 4) <> '????' THEN replace(game_date, '?', '/') END) COLLATE "C" DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_date_asc_id_idx
  ON games ((CASE WHEN left(game_date, 4) <> '????' THEN replace(game_date, '?', ':') END) COLLATE "C" ASC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_white_asc_id_idx
  ON games (lower(NULLIF(NULLIF(btrim(white), ''), '?') COLLATE "und-x-icu") ASC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_white_desc_id_idx
  ON games (lower(NULLIF(NULLIF(btrim(white), ''), '?') COLLATE "und-x-icu") DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_black_asc_id_idx
  ON games (lower(NULLIF(NULLIF(btrim(black), ''), '?') COLLATE "und-x-icu") ASC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_black_desc_id_idx
  ON games (lower(NULLIF(NULLIF(btrim(black), ''), '?') COLLATE "und-x-icu") DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_event_asc_id_idx
  ON games (lower(NULLIF(NULLIF(btrim(event), ''), '?') COLLATE "und-x-icu") ASC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS games_event_desc_id_idx
  ON games (lower(NULLIF(NULLIF(btrim(event), ''), '?') COLLATE "und-x-icu") DESC NULLS LAST, id DESC);

COMMIT;
