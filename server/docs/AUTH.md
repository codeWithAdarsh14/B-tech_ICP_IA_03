# TypeRace Authentication & Authorization Module

Owned by **Member 3** — Production Authentication, Session Management, RBAC, Guest Access, and Admin Controls.

## 1. Architecture & File Map

```text
server/
├── scripts/
│   └── seedAdmin.js                  # Controlled admin provisioning (`npm run seed:admin`)
├── src/
│   ├── config/
│   │   ├── db.js                     # Mongoose connect/disconnect helpers
│   │   └── env.js                    # Environment config & secret enforcement
│   ├── constants/
│   │   └── auth.constants.js         # ROLES, ACCOUNT_STATUS, TOKEN_TYPES, AUDIT_ACTIONS
│   ├── controllers/
│   │   ├── admin.controller.js       # Admin user management & audit log handlers
│   │   └── auth.controller.js        # Auth, guest, password, and session HTTP handlers
│   ├── middlewares/
│   │   ├── auth.middleware.js        # JWT Bearer verification & Socket.IO auth adapter
│   │   ├── csrf.middleware.js        # Double-submit cookie CSRF guard for cookie refresh
│   │   ├── error.middleware.js       # Centralized operational error & Mongoose formatting
│   │   ├── rateLimit.middleware.js   # Endpoint-specific rate limiters
│   │   └── role.middleware.js        # RBAC, ban/suspension checks, resource ownership
│   ├── models/
│   │   ├── AuditLog.js               # Admin/security action audit trail
│   │   ├── GuestSession.js           # TTL-indexed temporary guest identities
│   │   ├── RefreshToken.js           # Hashed refresh tokens + family reuse detection
│   │   └── User.js                   # Registered user model (RACER / ADMIN)
│   ├── routes/
│   │   ├── admin.routes.js           # `/api/v1/admin/*` protected routes
│   │   └── auth.routes.js            # `/api/v1/auth/*` endpoints
│   ├── services/
│   │   └── auth.service.js           # Core auth business logic & shared `verifyAccessToken`
│   ├── utils/
│   │   ├── crypto.util.js            # SHA-256 token hashing, timing-safe comparison, durations
│   │   └── errors.js                 # Typed AppError classes
│   ├── validations/
│   │   └── auth.validation.js        # Zod input schemas & `validateRequest` middleware
│   ├── app.js                        # Express app setup
│   └── server.js                     # HTTP + Socket.IO server bootstrap
└── tests/
    └── auth.integration.test.js      # End-to-end integration tests (Node test + MongoMemoryServer)
```

---

## 2. REST API Reference (`/api/v1`)

### Authentication (`/api/v1/auth`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Register a new `RACER` (rejects `ADMIN` role). Optional `guestToken` upgrades a guest session. |
| `POST` | `/api/v1/auth/login` | Public | Authenticate via `email`, `username`, or `identifier` + `password`. |
| `POST` | `/api/v1/auth/logout` | Optional Auth + CSRF (if cookie) | Revoke current session family or all sessions (`{ allSessions: true }`). |
| `POST` | `/api/v1/auth/refresh` | Refresh Token / Cookie + CSRF | Rotate refresh token and issue new access token. Detects token reuse. |
| `POST` | `/api/v1/auth/guest` | Public | Create a temporary `GUEST` session with unique `guestId` and JWT. |
| `POST` | `/api/v1/auth/guest/upgrade` | `GUEST` | Upgrade an active guest session into a permanent `RACER` account. |
| `POST` | `/api/v1/auth/forgot-password` | Public | Request password reset (stores SHA-256 hash + expiry; generic response prevents enumeration). |
| `POST` | `/api/v1/auth/reset-password` | Public | Reset password using token; revokes all active sessions. |
| `POST` | `/api/v1/auth/change-password` | `RACER` / `ADMIN` | Change password using current password; rotates tokens and revokes prior sessions. |
| `GET` | `/api/v1/auth/me` | Authenticated | Return sanitized current `RACER`, `ADMIN`, or `GUEST` profile. |
| `GET` | `/api/v1/auth/csrf-token` | Public | Issue a fresh `typerace_csrf_token` cookie for SPA cookie-based refresh calls. |

### Admin User Management (`/api/v1/admin`)

All routes require `authMiddleware` + `roleMiddleware('ADMIN')`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/v1/admin/users` | Paginated, filterable user directory (`page`, `limit`, `role`, `status`, `isBanned`, `search`). |
| `GET` | `/api/v1/admin/users/:userId` | Retrieve detailed user record (including ban metadata). |
| `PATCH` | `/api/v1/admin/users/:userId/ban` | Ban user, increment `tokenVersion`, revoke all sessions, write `AuditLog`. |
| `PATCH` | `/api/v1/admin/users/:userId/unban` | Unban user and restore `ACTIVE` status, write `AuditLog`. |
| `PATCH` | `/api/v1/admin/users/:userId/status` | Set user status (`ACTIVE` or `SUSPENDED`), write `AuditLog`. |
| `PATCH` | `/api/v1/admin/users/:userId/role` | Update user role (`RACER` or `ADMIN`), write `AuditLog`. |
| `GET` | `/api/v1/admin/audit-logs` | Paginated administrative audit logs. |

---

## 3. Team Integration Guide

Other modules (rooms, matchmaking, race engine, leaderboards, analytics) **must not** implement separate JWT verification logic. Reuse the shared middlewares and service:

### Express REST Routes

```javascript
const authMiddleware = require('../middlewares/auth.middleware');
const roleMiddleware = require('../middlewares/role.middleware');

// Allow any authenticated user (RACER, GUEST, or ADMIN) — banned users are automatically blocked
router.post('/rooms/join', authMiddleware, roomController.joinRoom);

// Allow only registered users (RACER or ADMIN), blocking GUEST
router.get('/analytics/me', authMiddleware, roleMiddleware('RACER', 'ADMIN'), analyticsController.getMine);

// Enforce resource ownership or ADMIN override
router.delete(
  '/replays/:userId/:replayId',
  authMiddleware,
  roleMiddleware.requireOwnershipOrAdmin('userId'),
  replayController.deleteReplay
);

// Admin-only route
router.get('/admin/users', authMiddleware, roleMiddleware('ADMIN'), adminController.getUsers);
```

Attached user identity on `req.user`:
- `req.user.userId` (or `req.user.id`): MongoDB ObjectId string for `RACER`/`ADMIN`, or `guest_<uuid>` for `GUEST`
- `req.user.username`: Display username
- `req.user.role`: `'RACER' | 'GUEST' | 'ADMIN'`
- `req.user.isGuest`: `boolean`
- `req.user.isBanned`: `boolean`

### Socket.IO Handshake Authentication

`server/src/server.js` already attaches `io.use(authMiddleware.socketAuthMiddleware)`.
For custom namespaces or standalone Socket.IO setups:

```javascript
const { socketAuthMiddleware } = require('../middlewares/auth.middleware');
// or direct token verification:
const { verifyAccessToken } = require('../services/auth.service');

io.use(socketAuthMiddleware);

io.on('connection', (socket) => {
  // Verified identity available on socket.user and socket.data.user
  const { userId, username, role, isGuest } = socket.user;
});
```

---

## 4. Security Controls Implemented

- **Passwords**: Hashed with bcrypt (`BCRYPT_SALT_ROUNDS`, default `12`) and constant-time dummy comparison on unknown accounts.
- **Short-lived Access Tokens**: Default `15m` JWTs validated against their active refresh-session family, `tokenVersion`, and live account status (`ACTIVE` / not banned / not suspended). Single-session logout invalidates that session's access token immediately.
- **Refresh Token Rotation & Reuse Detection**: Raw refresh tokens are never persisted; only SHA-256 digests are stored with a `familyId`. Replay of a rotated/revoked token revokes the entire session family atomically.
- **Password Reset Tokens**: Stored exclusively as SHA-256 hashes with short expiration (`15m` default); reset invalidates all active sessions.
- **Cookie & CSRF Protection**: Refresh tokens are issued in `HttpOnly`, `SameSite` cookies scoped to `/api/v1/auth`. Cookie-authenticated `/refresh` and `/logout` validate `X-CSRF-Token` against the CSRF cookie using constant-time comparison.
- **Rate Limiting**: Dedicated limiters protect `/login`, `/register`, `/forgot-password`, `/reset-password`, `/refresh`, and `/guest`.
- **Controlled Admin Provisioning**: Public `/register` rejects `ADMIN`. Admins are created via `npm run seed:admin` with `ADMIN_SEED_*` environment variables.

---

## 5. Authentication & JWT Environment Configuration

The backend loads all authentication configuration through [`src/config/env.js`](../src/config/env.js) (`dotenv` reads `server/.env` if present).

### JWT Environment Variables

| Variable | Purpose | Default / Rule |
|---|---|---|
| `JWT_SECRET` | Legacy compatibility fallback for access tokens only | Optional fallback when `JWT_ACCESS_SECRET` is unset; never used for refresh tokens; placeholders (`change_me*`) are rejected in production. |
| `JWT_ACCESS_SECRET` | Signs and verifies `ACCESS` JWTs | Preferred access-token secret. Production requires a non-placeholder secret of at least 32 characters, distinct from `JWT_REFRESH_SECRET`. |
| `JWT_REFRESH_SECRET` | Signs and verifies `REFRESH` JWTs | Required in production (no fallback to `JWT_SECRET`); must be a non-placeholder secret of at least 32 characters, distinct from `JWT_ACCESS_SECRET`. |
| `JWT_ACCESS_EXPIRES_IN` | Registered user access-token TTL | `15m` (validated positive duration string, e.g., `15m`, `30s`, `1h`). |
| `JWT_REFRESH_EXPIRES_IN` | Refresh-token & cookie TTL | `7d` (validated positive duration string; drives both JWT `exp` and `RefreshToken.expiresAt`). |
| `GUEST_SESSION_EXPIRES_IN` | Guest session & guest JWT TTL | `24h` (validated positive duration string; drives both guest JWT `exp` and `GuestSession.expiresAt`). |
| `JWT_ISSUER` | Expected `iss` claim on all JWTs | `typerace-auth` |
| `JWT_AUDIENCE` | Expected `aud` claim on all JWTs | `typerace-api` |

### Other Security Environment Variables

| Variable | Purpose | Default / Rule |
|---|---|---|
| `BCRYPT_SALT_ROUNDS` | Password hashing cost | `12` (test mode uses `4`) |
| `PASSWORD_RESET_EXPIRES_MINUTES` | Reset-token lifetime | `15` |
| `EXPOSE_RESET_TOKEN_IN_DEV` | Return the reset token for local development | Disabled unless set to `true`; ignored in production. |

Admin provisioning uses `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` (and optional `ADMIN_SEED_USERNAME`) with `npm run seed:admin`.

---

## 6. Token Lifecycles & Validation Rules

### Access Token Lifecycle (`RACER` / `ADMIN`)

1. **Issuance**: `signAccessTokenForUser` signs an `HS256` JWT with `JWT_ACCESS_SECRET`, `expiresIn: JWT_ACCESS_EXPIRES_IN` (`15m`), `issuer: JWT_ISSUER`, and `audience: JWT_AUDIENCE`.
2. **Payload**: `{ sub: userId, sid: familyId, username, role, isGuest: false, tv: tokenVersion, tokenType: 'ACCESS', jti, iat, exp, iss, aud }`.
3. **Verification (`verifyAccessToken` / `authMiddleware` / `socketAuthMiddleware`)**:
   - Extracts `Authorization: Bearer <token>` (or `socket.handshake.auth.token` for Socket.IO).
   - Verifies signature against `JWT_ACCESS_SECRET`, `HS256` algorithm, `iss === JWT_ISSUER`, `aud === JWT_AUDIENCE`, and `exp`.
   - Verifies `tokenType === 'ACCESS'`, valid registered role (`RACER` or `ADMIN`), `isGuest !== true`, and valid MongoDB ObjectId `sub`.
   - Loads `User` from MongoDB, checks `checkAccountAccess()` (blocks banned/suspended/inactive accounts), matches `tv === user.tokenVersion`, and confirms an active non-revoked, unexpired `RefreshToken` record exists for `(userId, sid)`.
   - Attaches the normalized identity to `req.user` (`req.auth`) or `socket.user` (`socket.data.user`).

### Refresh Token Lifecycle

1. **Issuance**: `createRefreshSession` / `signRefreshToken` signs an `HS256` JWT with `JWT_REFRESH_SECRET`, `expiresIn: JWT_REFRESH_EXPIRES_IN` (`7d`), `issuer: JWT_ISSUER`, and `audience: JWT_AUDIENCE`.
2. **Payload & Storage**: `{ sub: userId, fid: familyId, tv: tokenVersion, tokenType: 'REFRESH', jti, iat, exp, iss, aud }`. Only the SHA-256 hash (`tokenHash`) is persisted in MongoDB `RefreshToken` alongside `familyId`, `parentTokenHash`, `expiresAt`, and `isRevoked`.
3. **Verification & Rotation (`verifyRefreshToken` / `refreshAuthSession`)**:
   - Verifies signature against `JWT_REFRESH_SECRET`, `HS256` algorithm, `iss`, `aud`, `exp`, and `tokenType === 'REFRESH'`.
   - Looks up `RefreshToken` by `tokenHash`. If `isRevoked` is `true` (token reuse), revokes the entire `familyId` (`REUSE_DETECTED`) and rejects with `401 REFRESH_TOKEN_REUSE_DETECTED`.
   - Verifies `familyId` and `userId` match the JWT claims, checks `expiresAt > now`, verifies `User` access status and `tokenVersion`, creates a child token in the same `familyId`, and atomically marks the presented token as `ROTATED`.
4. **Revocation**: Single-session `/logout` revokes the token's `familyId` (`LOGOUT`); `allSessions: true`, password change/reset, and admin ban/suspension/role change increment `user.tokenVersion` and revoke all active `RefreshToken` records for the user.

### Guest Session Lifecycle

1. **Creation**: `POST /api/v1/auth/guest` creates a `guest_<uuid>` identity, persists a `GuestSession` document in MongoDB with `expiresAt = now + GUEST_SESSION_EXPIRES_IN` (`24h` default), and issues an `ACCESS` JWT signed with `JWT_ACCESS_SECRET` (`expiresIn: GUEST_SESSION_EXPIRES_IN`, `role: 'GUEST'`, `isGuest: true`, `sessionId: guestId`).
2. **Database-backed Verification**: `verifyAccessToken` does **not** rely on JWT expiration alone. On every request, it loads the `GuestSession` from MongoDB and enforces `isBanned === false`, `isActive === true`, `upgradedToUserId === null`, and `expiresAt > now`.
3. **Upgrade Compatibility**: `POST /api/v1/auth/guest/upgrade` (or `POST /api/v1/auth/register` with `guestToken`) atomically consumes the `GuestSession` (`isActive: false`, `upgradedToUserId`), creates a permanent `RACER` user, and issues standard access + refresh tokens while invalidating the old guest JWT immediately.

### Issuer & Audience Enforcement

- Both access and refresh tokens are signed with `issuer: JWT_ISSUER` (`typerace-auth`) and `audience: JWT_AUDIENCE` (`typerace-api`).
- Both `verifyAccessToken` and `verifyRefreshToken` pass `{ issuer: env.jwt.issuer, audience: env.jwt.audience }` to `jwt.verify`, rejecting tokens minted for any other issuer or audience with `401 INVALID_TOKEN` or `401 INVALID_REFRESH_TOKEN`.

### Token Expiration Behavior

- **Access token expired (JWT `exp`)**: returns `401` with `error.code = "TOKEN_EXPIRED"`. Client should call `POST /api/v1/auth/refresh`.
- **Refresh token expired (JWT `exp` or DB `expiresAt`)**: returns `401` with `error.code = "REFRESH_TOKEN_EXPIRED"` and clears auth cookies. User must re-authenticate.
- **Guest session expired**: expired guest JWT returns `401 TOKEN_EXPIRED`; expired MongoDB `GuestSession.expiresAt` returns `401 GUEST_SESSION_EXPIRED` (and TTL index removes expired guest documents).

---

## 7. Secret Generation, Local Setup & Production Requirements

### Generating Strong Secrets

Generate two independent cryptographically random secrets (at least 32 characters; 48+ bytes hex recommended):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Run it twice to produce distinct values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.

### Local Environment Configuration

1. Copy `server/.env.example` to `server/.env` (never commit `server/.env`, which is ignored by `.gitignore`).
2. Replace `change_me*` placeholders in `server/.env` with locally generated secrets.
3. In `development` and `test`, if `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` are unset or still set to placeholders (`change_me*`), `env.js` falls back to built-in dev-only defaults so local work and tests never sign tokens using the public placeholder string.

### Production Secret Requirements

When `NODE_ENV=production`, startup **fails immediately** if:
- `JWT_ACCESS_SECRET` (and legacy `JWT_SECRET`) or `JWT_REFRESH_SECRET` is missing or empty.
- Any secret uses a placeholder value (`change_me`, `change_me_access_secret_min_32_chars`, `change_me_refresh_secret_min_32_chars`, etc.).
- Any secret is shorter than 32 characters.
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` resolve to the same value.

### Legacy `JWT_SECRET` Compatibility & Migration

- Legacy deployments that only configured `JWT_SECRET` continue to resolve `env.jwt.accessSecret` from `JWT_SECRET` when `JWT_ACCESS_SECRET` is unset.
- `JWT_REFRESH_SECRET` **never** falls back to `JWT_SECRET`, preserving cryptographic separation between access and refresh tokens.
- **Migration steps**:
  1. Generate separate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values.
  2. Set both in the production environment (keep `JWT_SECRET` only if external legacy tooling still reads it during rollout; if `JWT_ACCESS_SECRET` equals `JWT_SECRET` during transition, `JWT_REFRESH_SECRET` must still be distinct).
  3. Remove `JWT_SECRET` once all deployments set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.

### Password-reset delivery status

The forgot-password endpoint currently creates a hashed, expiring reset token and returns the same generic response for known and unknown accounts. No email-delivery provider is wired in this repository. In non-production, the raw token is returned only when `EXPOSE_RESET_TOKEN_IN_DEV=true`; in production, the token is not delivered to the user yet. Before enabling production password recovery, the team must approve and connect a mail-delivery adapter. The adapter must receive the raw token only for sending the reset link; never log or return it in production responses.

---

## 8. Running Tests & Admin Seed

```bash
cd server
npm test
```

Seed an administrator:

```bash
cd server
# Set MONGODB_URI (or MONGO_URI), ADMIN_SEED_EMAIL, ADMIN_SEED_PASSWORD in .env
npm run seed:admin
```

The React administrator portal is available at `/admin/login`. It uses the existing `/api/v1/auth/login` endpoint and rejects non-`ADMIN` accounts in the client after the server authenticates them. All `/api/admin` and `/api/v1/admin` routes independently verify the signed access token, current account state, and administrator role; the frontend guard is only a navigation aid. Administrators can open `/admin` for database-backed metrics, `/admin/users` for searchable account status management, `/admin/rooms` and `/admin/races` for read-only records, and `/admin/audit-logs` for persisted administrative events. Flag review remains at `/admin/flags`.

Public registration cannot assign `ADMIN`. Provision the initial administrator only through the protected seed CLI described above. User status, ban, role, and flag-review changes use the existing audited server operations.
