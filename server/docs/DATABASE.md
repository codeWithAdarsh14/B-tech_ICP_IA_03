# TypeRace Database Setup

The backend uses the existing Mongoose connection in `src/config/db.js`. Authentication models use that same connection; there is no separate auth database or connection.

## Architecture and collections

`src/server.js` awaits the single `connectDB()` call before it listens for HTTP requests or accepts Socket.IO connections. The connector selects the `typerace` database, reuses concurrent connection attempts, and emits only safe connection status/error-type logs.

| Model / collection | Persistent data | Main references and indexes |
| --- | --- | --- |
| `User` / `users` | Racer accounts, password hashes, roles, account state, and profile settings | Unique normalized email and username |
| `GuestSession` / `guestsessions` | Temporary guest identities and status | Unique guest ID and TTL expiry; verification also checks expiry in application code |
| `RefreshToken` / `refreshtokens` | Refresh-token hashes, family/revocation metadata | Unique token hash and TTL expiry |
| `AuditLog` / `auditlogs` | Authentication/admin audit events | Timestamp and actor/action query indexes |
| `Room` / `rooms` | Room configuration, lifecycle status, host, and participants | Unique room code; mode/status lookup |
| `Race` / `races` | Prompt, lifecycle, room reference, and embedded race placements | Room/status and result-user/time indexes |
| `Keystroke` / `keystrokes` | Submitted key-event batches | Unique race/user/sequence tuple |
| `RaceResult` / `raceresults` | Per-player result metrics used by profiles and leaderboards | User/date, date/WPM, race and user indexes |
| `Flag` / `flags` | Anti-cheat review records | Status/severity/time and user indexes |

Leaderboards and profile statistics aggregate persisted `RaceResult` documents; they do not use a production in-memory result list. Admin analytics and audit views read their MongoDB models. The backend has no tournament model or tournament routes in this checkout.

## MongoDB Atlas configuration

1. Create or select the Atlas database user and cluster.
2. In Atlas Network Access, allow the server's deployment IP addresses.
3. Copy the Atlas connection URI and replace its password placeholder locally.
4. Save it in `server/.env` using `MONGODB_URI`:

```env
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-host>/typerace?retryWrites=true&w=majority
```

The database path must be `typerace`. The application prefers `MONGODB_URI` and continues to accept the existing `MONGO_URI` name for compatibility. If both are present, `MONGODB_URI` takes precedence. The `.env` file is ignored by Git. Do not put a real URI in source code, `.env.example`, documentation, logs, or commits. The database connector rejects a URI that explicitly selects a different database.

## Start the backend

From `server/`, run:

```sh
npm install
npm run dev
```

`src/server.js` awaits `connectDB()` before starting HTTP and Socket.IO. A missing URI or failed connection prevents the server from starting. Connection logs identify the database and error type only; they do not print the URI or driver error text.

The regular `npm run dev` command uses the configured URI. The separate `npm run dev:local` script deliberately starts MongoMemoryServer when `MONGO_URI` is absent; its data is temporary and disappears when that process stops. Use this only for local development, never as evidence of Atlas persistence. Tests create isolated memory databases and do not read the configured Atlas URI.

## Verify connection health

The database module exports `getDBHealth()` for an existing health route or operational check:

```js
const { getDBHealth } = require('./config/db');

app.get('/api/v1/health/db', (_req, res) => {
  const database = getDBHealth();
  res.status(database.connected ? 200 : 503).json({
    status: database.connected ? 'healthy' : 'unavailable',
    database,
  });
});
```

This is an integration snippet for the owner of the shared `app.js`; the current app's general health endpoint was left unchanged. The connection module also emits safe connected, disconnected, and error-type logs.

## Auth data and indexes

- `User` stores normalized email and username keys, password hashes, roles, account state, token version, and reset-token hashes. Email and normalized username are unique.
- `GuestSession` stores temporary guest identity and status separately from registered users. `expiresAt` has a TTL index, and auth verification also checks expiration in application code.
- `RefreshToken` stores SHA-256 token hashes and session-family metadata. The hash is unique, and expired records have a TTL index. Refresh verification checks expiry and revocation in application code.

Mongoose creates the declared model indexes. Index cleanup is asynchronous in MongoDB; the application does not rely on TTL cleanup for authorization decisions.

## Tests

Run from `server/`:

```sh
npm test
```

The auth and database integration tests use `mongodb-memory-server` and do not connect to Atlas or modify production data. They cover database connection reuse and health reporting, missing URI handling, sanitized connection failures, and persistence through the auth models.

The database persistence test writes a uniquely named test user, reads it after closing and reopening the Mongoose connection to the same isolated database, updates it, then removes only that test record. It does not test a complete backend process restart or Atlas. Do not point test configuration at a production database.

## Inspect saved Atlas records

In Atlas Data Explorer, select the `typerace` database and inspect the collections listed above. For a safe smoke test, use a dedicated Atlas test database/user and a separate process/configuration; do not create test records in a production database. The application selects `typerace` at connection time, so a URI path naming another database does not change the selected application database.

## In-memory runtime state

The following data is runtime coordination rather than durable application records:

- Active Socket.IO race objects and per-race typing batches are held in maps while a race runs; submitted keystroke batches, race documents, and results are written to MongoDB.
- Matchmaking and reconnect timers/trigger guards are held in maps/sets; rooms, participants, and status changes are persisted.
- Scoring and anti-cheat maps/sets are request/race-local calculations, not authoritative storage.

These maps do not coordinate multiple server instances. Multi-instance matchmaking and Socket.IO room coordination would require a shared adapter/coordination service and is a separate deployment concern. A server restart ends active runtime races/timers; persisted room/race/result documents remain in MongoDB.

Race finalization upserts results by race and player, backed by a partial unique index for ObjectId race references. Room/race completion is marked finished only after result writes succeed. Transient write failures emit `race:persistence:error`, retry up to three times, and never emit the successful `race:result` event unless persistence completes. The browser displays a retry/failure message for that event. Existing databases with duplicate `(raceId, userId)` ObjectId pairs must be reviewed before the unique index can be built; index creation does not delete or rewrite records.

Admin room and completed-race views use authenticated, paginated MongoDB queries at `/api/admin/rooms` and `/api/admin/races`. They return read-only data. User management, dashboard analytics, flag review, and audit-log APIs remain on the existing admin routes.

## Common connection errors

- **`MONGODB_URI ... is not configured`**: Add the URI to `server/.env`. `MONGO_URI` remains a supported legacy name.
- **URI targets a different database**: Set the URI path to `/typerace`; the connector refuses to write to another database.
- **Server selection timeout / DNS error**: Check the cluster hostname, internet/DNS access, and Atlas IP access list.
- **Authentication failure**: Check the Atlas database username/password and URL-encode reserved characters in the password.
- **TLS or certificate error**: Use the current Atlas-provided `mongodb+srv://` URI and a supported Node.js runtime.

Connection errors are reported without printing the URI. Never paste a real URI into an issue, chat, test output, or repository file.
