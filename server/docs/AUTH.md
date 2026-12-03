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

## 5. Authentication Environment

The backend reads these authentication settings through `src/config/env.js`:

| Variable | Purpose | Default / rule |
|---|---|---|
| `JWT_ACCESS_SECRET` | Signs access tokens | Falls back to `JWT_SECRET`; production requires a non-placeholder secret. |
| `JWT_REFRESH_SECRET` | Signs refresh tokens | Production requires a non-placeholder secret. |
| `JWT_ACCESS_EXPIRES_IN` | Access-token lifetime | `15m` |
| `JWT_REFRESH_EXPIRES_IN` | Refresh-token lifetime | `7d` |
| `GUEST_SESSION_EXPIRES_IN` | Guest JWT and session lifetime | `24h` |
| `JWT_ISSUER`, `JWT_AUDIENCE` | JWT issuer/audience checks | `typerace-auth`, `typerace-api` |
| `BCRYPT_SALT_ROUNDS` | Password hashing cost | `12` (test mode uses `4`) |
| `PASSWORD_RESET_EXPIRES_MINUTES` | Reset-token lifetime | `15` |
| `EXPOSE_RESET_TOKEN_IN_DEV` | Return the reset token for local development | Disabled unless set to `true`; ignored in production. |

Admin provisioning uses `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` (and optional `ADMIN_SEED_USERNAME`) with `npm run seed:admin`.

### Password-reset delivery status

The forgot-password endpoint currently creates a hashed, expiring reset token and returns the same generic response for known and unknown accounts. No email-delivery provider is wired in this repository. In non-production, the raw token is returned only when `EXPOSE_RESET_TOKEN_IN_DEV=true`; in production, the token is not delivered to the user yet. Before enabling production password recovery, the team must approve and connect a mail-delivery adapter. The adapter must receive the raw token only for sending the reset link; never log or return it in production responses.

## 6. Running Tests & Admin Seed

```bash
cd server
npm test
```

Seed an administrator:

```bash
cd server
# Set MONGO_URI, ADMIN_SEED_EMAIL, ADMIN_SEED_PASSWORD in .env
npm run seed:admin
```
