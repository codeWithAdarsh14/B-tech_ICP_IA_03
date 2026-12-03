# TypeRace Database Setup

The backend uses the existing Mongoose connection in `src/config/db.js`. Authentication models use that same connection; there is no separate auth database or connection.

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

## Common connection errors

- **`MONGODB_URI ... is not configured`**: Add the URI to `server/.env`. `MONGO_URI` remains a supported legacy name.
- **URI targets a different database**: Set the URI path to `/typerace`; the connector refuses to write to another database.
- **Server selection timeout / DNS error**: Check the cluster hostname, internet/DNS access, and Atlas IP access list.
- **Authentication failure**: Check the Atlas database username/password and URL-encode reserved characters in the password.
- **TLS or certificate error**: Use the current Atlas-provided `mongodb+srv://` URI and a supported Node.js runtime.

Connection errors are reported without printing the URI. Never paste a real URI into an issue, chat, test output, or repository file.
