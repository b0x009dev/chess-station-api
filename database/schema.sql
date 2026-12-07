BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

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

CREATE INDEX IF NOT EXISTS games_search_trgm_idx
  ON games USING gin (lower((white || chr(9) || black || chr(9) || event) COLLATE "und-x-icu") gin_trgm_ops);

CREATE TABLE IF NOT EXISTS catalog_size (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  total integer NOT NULL CHECK (total >= 0)
);

CREATE TABLE IF NOT EXISTS game_suggestions (
  field text NOT NULL CHECK (field IN ('white', 'black', 'event')),
  value text COLLATE "C" NOT NULL,
  search_key text COLLATE "C" GENERATED ALWAYS AS (lower(value COLLATE "und-x-icu")) STORED,
  occurrences bigint NOT NULL CHECK (occurrences >= 0),
  PRIMARY KEY (field, value)
);

CREATE INDEX IF NOT EXISTS game_suggestions_prefix_idx
  ON game_suggestions (field, search_key, value) INCLUDE (occurrences);

CREATE OR REPLACE FUNCTION rebuild_game_suggestions() RETURNS void
LANGUAGE sql SET search_path FROM CURRENT AS $$
  LOCK TABLE games IN SHARE MODE;
  TRUNCATE game_suggestions;
  INSERT INTO game_suggestions (field, value, occurrences)
  SELECT field, value, count(*)
  FROM games
  CROSS JOIN LATERAL (VALUES
    ('white', btrim(white) COLLATE "C"),
    ('black', btrim(black) COLLATE "C"),
    ('event', btrim(event) COLLATE "C")
  ) AS entries(field, value)
  WHERE value NOT IN ('', '?')
  GROUP BY field, value;
$$;

CREATE OR REPLACE FUNCTION update_game_suggestions() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  entry record;
  remaining bigint;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    UPDATE catalog_size SET total = 0 WHERE singleton;
    RETURN NULL;
  ELSIF TG_OP = 'INSERT' THEN
    UPDATE catalog_size SET total = total + 1 WHERE singleton;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE catalog_size SET total = total - 1 WHERE singleton;
  END IF;

  FOR entry IN
    SELECT field, value, sum(delta) AS delta
    FROM (VALUES
      ('white', btrim(OLD.white) COLLATE "C", -1),
      ('black', btrim(OLD.black) COLLATE "C", -1),
      ('event', btrim(OLD.event) COLLATE "C", -1),
      ('white', btrim(NEW.white) COLLATE "C", 1),
      ('black', btrim(NEW.black) COLLATE "C", 1),
      ('event', btrim(NEW.event) COLLATE "C", 1)
    ) AS entries(field, value, delta)
    WHERE value NOT IN ('', '?')
    GROUP BY field, value
    HAVING sum(delta) <> 0
    ORDER BY field, value
  LOOP
    IF entry.delta > 0 THEN
      INSERT INTO game_suggestions (field, value, occurrences)
      VALUES (entry.field, entry.value, entry.delta)
      ON CONFLICT (field, value) DO UPDATE
        SET occurrences = game_suggestions.occurrences + EXCLUDED.occurrences;
    ELSE
      UPDATE game_suggestions
      SET occurrences = occurrences + entry.delta
      WHERE field = entry.field AND value = entry.value
      RETURNING occurrences INTO remaining;

      IF remaining = 0 THEN
        DELETE FROM game_suggestions WHERE field = entry.field AND value = entry.value;
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER games_update_suggestions
  AFTER INSERT OR UPDATE OF white, black, event OR DELETE ON games
  FOR EACH ROW EXECUTE FUNCTION update_game_suggestions();

CREATE OR REPLACE TRIGGER games_reset_catalog_size
  AFTER TRUNCATE ON games
  FOR EACH STATEMENT EXECUTE FUNCTION update_game_suggestions();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM catalog_size) THEN
    INSERT INTO catalog_size (total) SELECT count(*)::integer FROM games;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM game_suggestions) THEN
    PERFORM rebuild_game_suggestions();
  END IF;
END;
$$;

COMMIT;
