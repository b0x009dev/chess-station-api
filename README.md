# ChessStation API

ChessStation is a chess database and analysis system for studying games and positions, researching openings, and preparing for opponents and tournaments. The first release provides a searchable catalog and tools for replaying, editing, and analyzing individual games.

ChessStation API stores games in PostgreSQL. It preserves the full PGN and extracts the metadata needed to search, sort, and display records. The web client uses API v1 to access the demo catalog of approximately 4.7 million games.

## Demo

- [ChessStation](http://201.34.159.85/chess-station/)
- [Swagger UI](http://201.34.159.85/chess-station/api-docs/)
- [ChessStation Web repository](https://github.com/b0x009dev/chess-station-web)

The public API base URL is `http://201.34.159.85/chess-station/api/v1`.

## System design

The catalog lists each game's players, event, date, and result. The editor uses the complete PGN to replay the moves. List responses carry metadata only, which keeps pages small. The endpoint for an individual game also returns the full PGN for replay and export.

The API validates the request and checks the PGN's leading tag pairs. The web client uses a chess rules library to check move legality and replay supported records. It runs Stockfish in the browser. The client can still show and export a stored PGN that it cannot replay or edit.

The sample and main catalogs use the same schema, indexes, and API contract. The 100-game sample supports repeatable local tests. The main catalog is used to assess search performance and verify how the application handles the range of names, events, and partial dates found in the full dataset.

## Local setup

Use Node.js 24 and PostgreSQL 18 with ICU support. The schema uses the `und-x-icu` collation and the `pg_trgm` extension.

Install the Node.js dependencies with `npm ci`. Connect through `psql` as a PostgreSQL administrator and create a role and a separate database for the demo dataset. If your local connection requires a password, set one with `\password chess_station`.

~~~sql
CREATE ROLE chess_station LOGIN;
CREATE DATABASE chess_station_demo OWNER chess_station;
~~~

Copy `.env.example` to `.env`. Set `PGDATABASE=chess_station_demo` and supply your connection settings. If the role cannot create `pg_trgm`, ask a database administrator to enable the extension in the target database before running `npm run init-db`.

~~~sh
npm run init-db
npm start
~~~

The API listens on `127.0.0.1:3001` by default. Local Swagger UI is available at [http://127.0.0.1:3001/api-docs/](http://127.0.0.1:3001/api-docs/). In another terminal, load the 100 bundled games with `npm run seed:demo`.

### Configuration

| Variable | Example | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port |
| `OPENAPI_SERVER_URL` | `/api/v1` | Base path for Swagger UI requests. An empty value uses the server URL declared in `openapi.yaml`. |
| `PGHOST` / `PGPORT` | `127.0.0.1` / `5432` | PostgreSQL endpoint |
| `PGDATABASE` | `chess_station_catalog` | Target database. Use `chess_station_demo` for the local setup above. |
| `PGUSER` / `PGPASSWORD` | `chess_station` / empty | PostgreSQL credentials |

Process environment variables take precedence over `.env`. The seed and scenario scripts use `PORT` to locate the local API.

### Running with the sample catalog

The sample files are in `scripts/data/demo-games`, with one game per file. The seed script posts each PGN separately through `POST /games`. This exercises the same validation, metadata extraction, and search updates as saving a new game in the editor. Each successful run adds another copy of the dataset. If a request fails partway through, the games already inserted remain in the database.

Run the service and the seed script with the same `PORT`. Use different ports and database names when running more than one local API instance. Game URLs contain database-local IDs, so the same URL can identify a different game after changing the connected database.

Before resetting the sample, confirm that `PGDATABASE` points to the demo database. The name passed to `clear-db` must match the database the script connects to. The command truncates games and suggestions, including records added through the editor, and resets the identity sequence.

## HTTP API

The paths below are relative to `/api/v1`. The public deployment exposes the same routes under `/chess-station/api/v1`. The contract, including field definitions and error responses, is specified in `openapi.yaml` and rendered in Swagger UI. A future incompatible contract can use a separate versioned path.

| Method and path | Purpose | Success |
| --- | --- | --- |
| `GET /games` | List games with filtering, sorting, and pagination | `200` |
| `GET /games/suggestions` | Suggest player names or events by prefix | `200` |
| `GET /games/{id}` | Retrieve a record with its full PGN | `200` |
| `POST /games` | Create a game and return the assigned ID and record | `201` |
| `PUT /games/{id}` | Replace the stored PGN and return the updated record | `200` |
| `DELETE /games/{id}` | Delete a game | `204` |

### Listing and filtering games

The list response contains the records for the current page in `items`, the total number of matches in `total`, and the effective `page` and `limit`. An empty database, a filter with no matches, and an out-of-range page all return `200` with an empty `items` array. In the last case, `total` still reports the number of matches.

| Parameter | Behavior |
| --- | --- |
| `player` | Case-insensitive literal substring in either player's name |
| `white`, `black`, `event` | Case-insensitive literal substring in the specified field |
| `yearFrom`, `yearTo` | Inclusive year bounds from 1 to 9999 |
| `result` | Exact PGN result, one of `1-0`, `0-1`, `1/2-1/2` and `*` |
| `sort` | Sort by date added, game date, either player's name, or event. Defaults to `added`. |
| `page` | One-based page number. Defaults to 1. |
| `limit` | Page size from 1 to 100. Defaults to 20. |

A game must satisfy all filters. Within the `player` filter, a match in either player's name is sufficient. A year filter requires a known year. Games with an unknown month or day can still match. The API sorts results before selecting the page. Game date sorting puts unknown years last, then puts unknown months and days after known values within their respective groups. The game ID breaks ties.

The following commands are read-only examples for a local API. Results depend on the connected catalog.

~~~sh
curl -fsS 'http://127.0.0.1:3001/api/v1/games?player=Anderssen&yearFrom=1851&yearTo=1851&sort=date-asc&limit=5'
curl -fsS 'http://127.0.0.1:3001/api/v1/games/suggestions?field=player&q=And'
curl -fsS 'http://127.0.0.1:3001/api/v1/games?player=Anderssen&result=1-0&limit=5'
~~~

### Suggestions

`GET /games/suggestions` accepts `field` and `q`. Choose `player`, `white`, `black` or `event` and provide a prefix from 2 to 255 characters. The response has up to eight values in `items`. A complete value matching the prefix takes precedence. The remaining suggestions are ordered by the number of occurrences. Selecting a suggestion fills the client's search field. Submitting the search retrieves the matching games.

### Writes and validation

- Create and update requests take a JSON object with a single field, `pgn`. Express limits the JSON body to 1 MiB. The decoded PGN string may occupy up to 128 KiB in UTF-8.
- The API parses the leading PGN tag pairs and rejects malformed or duplicate tags. It checks the lengths of player and event values and validates the `Date` and `Result` tags.
- A known PGN year must be between 1400 and the current UTC year, inclusive. Known month and day values are checked against the calendar. The API accepts partial dates such as `1851.??.??` and `????.02.29`.
- Game IDs are positive integers in the PostgreSQL `integer` range. If a `PUT` request submits the same PGN, `updatedAt` stays the same. Replacing the PGN updates `updatedAt` and preserves `createdAt`.

API errors include `code`, `message`, and optional `details`. Clients can use the stable `code` to handle the error. A rejected PGN date includes `Date` in the field details.

| HTTP status | Error code | Meaning |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Invalid request parameters, JSON or PGN |
| `404` | `GAME_NOT_FOUND` | The game does not exist |
| `404` | `NOT_FOUND` | Unknown API route |
| `413` | `PAYLOAD_TOO_LARGE` | HTTP body exceeds the allowed size |
| `429` | `TOO_MANY_REQUESTS` | Request rate exceeds the public proxy limit |
| `500` | `INTERNAL_ERROR` | Unexpected server failure |

## Architecture and data model

| Layer | Location | Responsibility |
| --- | --- | --- |
| HTTP | `src/routes/` and `src/controllers/` | Parse HTTP inputs, call the corresponding service and return the response. |
| Service | `src/services/` | Validate request parameters and PGN headers, extract metadata, and enforce the rules for storing and retrieving games. |
| Persistence | `src/repositories/` | Query PostgreSQL and map stored fields to API responses. |
| Schema and maintenance | `database/` | Create tables, indexes and triggers, import snapshots and maintain the catalog. |
| Catalog preparation | `scripts/` | Prepare large datasets, load the small fixture through the API and exercise the HTTP contract. |

Express handles HTTP requests and responses. The service layer applies validation and game storage rules, and the repository keeps SQL out of the HTTP layer. PostgreSQL supports indexed queries and updates games, suggestions, and the catalog count within a transaction.

### Game record

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | `integer` | Generated primary key |
| `pgn` | `text` | Full PGN accepted by the API or loaded from the prepared dataset |
| `white`, `black`, `event` | `text` | Searchable metadata from the game header |
| `game_date` | `text` | PGN date, exposed as `date` |
| `result` | `text` | PGN result marker |
| `created_at`, `updated_at` | `timestamptz` | Record timestamps, exposed as `createdAt` and `updatedAt` |

The PGN date records when the game was played. The timestamps record when the database entry was created or last edited. Storing the PGN date as text preserves unknown months and days in historical records.

### Source PGN and catalog metadata

The stored PGN retains all tags supplied in the write request, including those outside the catalog's search fields. Corrections to the indexed names and events can be applied separately. A game can therefore be found under a corrected name and still be exported with the original PGN spelling.

Each database assigns its own game IDs. For bulk imports, the preparation script assigns higher IDs to higher-priority games. Default sorting breaks ties in the import timestamp by descending ID. Editing a stored game preserves its ID. By default, games added after the import appear first. Game date is a separate sort key.

### Search at catalog scale

Substring search uses PostgreSQL's `lower()` with the ICU collation to compare text without regard to case. For fragments with at least three consecutive letters or digits, the query adds a condition that can use the trigram index to narrow the candidate set. The literal substring check in each requested field determines the final matches. Short queries and common names can match many records and take longer to count.

The `catalog_size` table supplies the exact total for unfiltered requests. It is maintained in the same transaction as inserts and deletes. Filtered requests calculate the exact count and retrieve one page in the same SQL statement. Offset pagination supports numbered pages and allows the client to show the total number of pages. Large offsets and filters that match many games, including broad year filters, can increase response time.

The `game_suggestions` table stores distinct names and event values with occurrence counts. Its prefix index lets autocomplete search those values directly. Writes update the suggestion counts transactionally, and the bulk importer rebuilds them after loading a dataset. The client gets suggestions from the metadata index, so autocomplete works across the catalog with only a short list of values in each response.

## Catalog maintenance

The main catalog combines Lichess Broadcasts with ChessStation's curated game collection. The broadcasts cover recent tournaments. The curated collection adds historical events, World Championship and Candidates games, Olympiads, and other competitions. Together they support research across periods and levels of play. The repository bundles a separate 100-game set for local testing.

### Source data and preparation

- Lichess Broadcasts supplies tournament games under CC BY-SA 4.0. Prepared PGNs retain source and license information where the source provides it. [Lichess Broadcasts downloads](https://database.lichess.org/#broadcasts)
- Large source archives and prepared imports are kept separately from the repository. The files under `scripts/data/demo-games` and `scripts/data/historical-games` are inputs to the preparation script. A rebuilt catalog can differ in size from the published catalog because it uses the inputs available to that run.
- Preparation retains a replayable main line. The preparation script excludes games with unsupported starting positions and represents invalid or missing dates as unknown. It identifies duplicates by comparing both player names, the date, event, round, and moves with the move numbers removed. It retains the highest-priority entry for each matching key. Differences in source metadata can leave several versions of a game in the catalog.
- `normalize:catalog` is a separate maintenance operation for known defects in existing player and event metadata. It preserves PGN, game IDs, and record timestamps.

### Commands

| Command | Purpose |
| --- | --- |
| `npm run init-db` | Apply the schema and initialize supporting tables. Existing games are preserved. |
| `npm run prepare:catalog -- broadcast.pgn catalog.csv` | Combine a prepared broadcast PGN with the bundled files, deduplicate matching records, and write a new CSV. |
| `npm run import:catalog -- catalog.csv` | Load the CSV with PostgreSQL `COPY`. Requires `psql` on `PATH` and an empty `games` table. |
| `npm run normalize:catalog -- <database>` | Correct known metadata defects in the connected database, preserving PGN and game IDs. |
| `npm run clear-db -- <database>` | Remove all games and suggestions from the connected database and reset the identity sequence. |

For `normalize:catalog` and `clear-db`, `PGDATABASE` selects the database and `<database>` confirms its name.

Use `pgn-extract` to check that the moves can be replayed and keep the main line from the raw broadcast PGN before running `prepare:catalog`.

~~~sh
pgn-extract -C -N -V --nosetuptags --nobadresults --minply 2 --quiet -w 10000 -l broadcast.log -o broadcast.pgn broadcast-raw.pgn
~~~

### Preparing and loading a snapshot

1. Decompress the monthly broadcast downloads and combine the PGN files in chronological order. Run the `pgn-extract` command above to keep main lines without comments, variations, or numeric annotation glyphs. Review the log for rejected games.
2. Run `npm run prepare:catalog -- broadcast.pgn catalog.csv`. Use an output path that does not already exist. The script combines the broadcast and bundled records, normalizes their metadata, and assigns IDs by priority. It reports the number of selected records from each source.
3. Set `PGDATABASE` to a separate, empty database and run `npm run init-db`, then `npm run import:catalog -- catalog.csv`. The import needs `psql` on `PATH` and a role that owns the target tables. In one transaction, it locks `games` exclusively, loads the rows with `COPY`, validates the ID sequence, updates the catalog count, and rebuilds the suggestion table.
4. Start an API instance on the new database. Check its game count, retrieve the full PGN for a few known historical and recent games, and verify autocomplete. Switch the deployment to the new database after those checks pass.

Pointing `PGDATABASE` to the new database switches the set of records available to clients. Because a snapshot starts with an empty games table, transfer any user-created or edited games that must carry over before switching databases.

### Using the two datasets

| Dataset | Intended use | Checks |
| --- | --- | --- |
| The 100-game demo | Local development and repeatable functional checks | Create, retrieve, update, and delete test games. Verify exact result counts and suggestions. Check that the retrieved PGN matches the original. |
| Main catalog | Search and playback at realistic scale | Check sorting with partial dates, search for both common and rare names, and test autocomplete. Compare the response times for broad and selective filters. |

Use the sample to reproduce a failure with a known dataset. Use the main catalog to assess index behavior and check varied source metadata against the same contract.

## Deployment

### Demo configuration

| Setting | Published value |
| --- | --- |
| API installation | `/opt/chess-station-api` |
| Runtime | Node.js 24 |
| Install production dependencies | `npm ci --omit=dev` |
| Service | `chess-station-api.service` |
| Express listener | `127.0.0.1:3002` |
| Database environment file | `/etc/chess-station-api/database.env` |
| Web root | `/var/www/chess-station` |
| Nginx route configuration | `/etc/nginx/snippets/chess-station-locations.conf` |

The service loads its database environment through a systemd drop-in. The file is in a root-owned configuration directory with restricted access. The service uses a dedicated PostgreSQL database and role. An empty `OPENAPI_SERVER_URL` preserves the public API URL in Swagger UI.

| Public route | Handler |
| --- | --- |
| `/chess-station/` | Static web client |
| `/chess-station/api/v1` | Express `/api/v1` |
| `/chess-station/api-docs/` | Express `/api-docs/` |

The public proxy limits request bodies to 2 MiB and allows 10 requests per second per IP address with a burst of 20. Express applies a 1 MiB limit to the JSON body. If either body limit is exceeded, the request returns `413 PAYLOAD_TOO_LARGE`. If a valid JSON body contains a `pgn` string over 128 KiB in UTF-8, the request returns `400 VALIDATION_ERROR`.

Use these JSON responses in the existing Nginx error locations to keep gateway errors consistent with Swagger UI and the API.

~~~nginx
location @chess_station_payload_too_large {
    default_type application/json;
    return 413 '{"code":"PAYLOAD_TOO_LARGE","message":"Request body is too large."}';
}

location @chess_station_too_many_requests {
    default_type application/json;
    return 429 '{"code":"TOO_MANY_REQUESTS","message":"Too many requests. Try again shortly."}';
}
~~~

### Release and rollback

- Prepare and verify the database before changing the service's connection settings. Apply schema changes to the target database before starting code that depends on them.
- Back up the configuration before changing Nginx routes. Run `nginx -t` before reloading Nginx. The host also serves [Notes](http://201.34.159.85/notes/) through separate routes.
- Verify that the API lists games and returns a known game by ID. Open Swagger UI and confirm that it uses the public API prefix. Check that the web client loads. If the deployment changed the selected catalog, retain the previous connection settings for rollback.

## Verification

Run the code checks and the API scenario from the repository root.

~~~sh
npm run lint
npm run test:scenario
~~~

Before running the scenario, confirm that the API listening on the configured `PORT` is connected to the separate demo database. The scenario uses HTTP to create temporary games and removes them during cleanup. It checks that PGN is stored unchanged, that a repeated `PUT` preserves the timestamp, and that game operations, pagination, case-insensitive search, autocomplete, and date validation work as expected.

For a read-only smoke test, check that a list returns metadata and that the endpoint for a single game also returns `pgn`. With an unchanged dataset, verify that pages for the same filter report the same `total`. Confirm that Swagger UI points to the same API prefix.

## Version 1 limits

Version 1 provides a shared catalog without authentication or per-user collections. Search covers game metadata. The web client edits one main line and analyzes the selected position. The API checks write requests and leading PGN tags, then stores the full PGN as supplied. Server-side replay and move validation are planned.

The schema stores player names and events as text on each game record. Several spellings of a player's name or several editions of one game may therefore appear in the catalog. Reliable statistics for a player or event will require linking aliases and identifying records that describe the same game.

The first release focuses on bulk import, exact result counts, and a direct path from a PGN to a game record. Preserving the PGN lets later versions extract more information from existing records. Separating HTTP handling, validation, and persistence allows those features to evolve independently while compatible clients continue to use API v1.

## Roadmap

### Catalogs, identity and provenance

Introduce named collections, source identifiers, and import history. Preserve versions of a record when their differences matter, and record the reason for each merge or correction. Add reference records for players, events, rounds, and teams so aliases can be resolved independently of the source PGN.

Track record counts by collection and keep a history of each import. Record where source corrections came from and distinguish those corrections from edits made to a personal copy of a game.

### Positions, openings and preparation

Add server-side replay and index normalized positions and move sequences for position search, transpositions and opening trees. Aggregate results by color, player, opponent, event and period. These indexes and statistics will support an opening encyclopedia, repertoire management, and preparation against individual opponents.

For opponent preparation, separate a player's games with White and Black, compare the lines played against a reference set, and retain the selection criteria. Saving the query and game IDs makes the resulting analysis traceable to the underlying records.

### Analysis and game annotation

Extend the record model to cover custom starting positions, game trees, comments and annotations. Store analysis results with the engine version and search settings so a full-game analysis can be repeated or compared with another engine. Add access to tablebase results and evaluated positions suitable for training.

Analysis over a full game can use the same move sequence as position search and produce a record of key decisions for review. Training modes can reuse those positions as exercises, with the original continuation, an engine line and an explanation stored as separate material.

Store the position, engine configuration, and principal variations in an analysis record linked to the game. Several analyses can then coexist for the same position, with the original game and its source available for each comparison.

### Users, tournaments and other clients

Introduce accounts and private or shared collections, followed by controls for collaboration and publication. Link games to tournaments, rounds, pairings, and standings to support event browsing and live coverage. Keep the versioned contract available to desktop, mobile, command-line, and interactive terminal clients. Use a new API version for changes that would break existing clients.
