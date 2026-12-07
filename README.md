# TypeRace – Multiplayer Typing Arena – PS 03 | Team CODEVANGUARD

TypeRace is a real-time multiplayer typing competition platform. Players can race in shared rooms, follow live typing progress, and review persisted race results, statistics, and leaderboards.


## 1. Project Title

**Problem Statement:** PS 03

**Team:** TEAM CODEVANGUARD

TypeRace combines live multiplayer typing races with server-side score calculation, account and guest authentication, and race history.

## 2. Team

<div style="width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; margin: 12px 0 16px;">
  <table style="width: 100%; border-collapse: collapse; border: 1px solid rgba(127, 127, 127, 0.25); font-family: inherit; font-size: 0.95rem; line-height: 1.5; text-align: left;">
    <thead>
      <tr style="background-color: rgba(127, 127, 127, 0.1); border-bottom: 2px solid rgba(127, 127, 127, 0.3);">
        <th scope="col" style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 600; white-space: nowrap;">Name</th>
        <th scope="col" style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 600; white-space: nowrap;">Roll No.</th>
        <th scope="col" style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 600; white-space: nowrap;">GitHub</th>
        <th scope="col" style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 600;">Primary Responsibility</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 500; white-space: nowrap;">Adarsh</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;">2415000074</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;"><a href="https://github.com/codeWithAdarsh14" target="_blank" rel="noopener noreferrer">codeWithAdarsh14</a></td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); min-width: 220px; white-space: normal; overflow-wrap: break-word;">Backend Development</td>
      </tr>
      <tr style="background-color: rgba(127, 127, 127, 0.04);">
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 500; white-space: nowrap;">Shivam Kumar</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;">2415001503</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;"><a href="https://github.com/sk7220068-bit" target="_blank" rel="noopener noreferrer">sk7220068-bit</a></td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); min-width: 220px; white-space: normal; overflow-wrap: break-word;">Authentication, Authorization and Database Integration</td>
      </tr>
      <tr>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 500; white-space: nowrap;">Aditya Pandey</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;">2415000100</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;"><a href="https://github.com/adityakumar-cs24" target="_blank" rel="noopener noreferrer">adityakumar-cs24</a></td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); min-width: 220px; white-space: normal; overflow-wrap: break-word;">Full Stack Development</td>
      </tr>
      <tr style="background-color: rgba(127, 127, 127, 0.04);">
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); font-weight: 500; white-space: nowrap;">Shivam Brithariya</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;">2415001495</td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); white-space: nowrap;"><a href="https://github.com/shivam941144" target="_blank" rel="noopener noreferrer">shivam941144</a></td>
        <td style="padding: 12px 16px; border: 1px solid rgba(127, 127, 127, 0.2); min-width: 220px; white-space: normal; overflow-wrap: break-word;">Frontend Development</td>
      </tr>
    </tbody>
  </table>
</div>

## 3. Live Links

| Resource | URL |
|---|---|
| Frontend deployment |https://b-tech-icp-ia-03.vercel.app/|
| Backend deployment | https://b-tech-icp-ia-03-1.onrender.com |
| Demo video | https://github.com/user-attachments/assets/94e10a48-9642-4379-90d0-1ba0a541e56a |

## 4. Tech Stack

| Area | Technologies found in the repository |
|---|---|
| Frontend | React 18, Vite 6, React Router 6, JavaScript, CSS |
| Backend | Node.js, Express 4, Mongoose 8, Zod |
| Database | MongoDB Atlas via Mongoose; MongoMemoryServer for explicitly selected local/test use |
| Real-time communication | Socket.IO server and client |
| Authentication and security | JSON Web Tokens, bcryptjs, cookie-parser, CORS, Helmet, express-rate-limit, Zod validation |
| Testing | Node.js test runner (`node:test`), Supertest, MongoMemoryServer; client auth-error tests use `node:test` |
| Development and deployment tools | npm, dotenv, Vite, Git; Artillery scenario configuration is present in `loadtest/race.yml` |

Redis is not integrated in the current application; its appearance in an environment example does not indicate an active Redis service.

## 5. Features

`[x]` indicates functionality found in the application source. `[ ]` means it is absent, incomplete, or not confirmed.

### Authentication and Users

- [x] User registration and login with hashed passwords.
- [x] Guest sessions.
- [x] JWT authentication and refresh-token handling.
- [x] Role-based authorization and protected admin APIs.
- [x] Profile statistics and race history backed by persisted race results.

### Multiplayer Typing

- [x] Public and private room flows, including create and join.
- [x] Ready state and synchronized race start.
- [x] Real-time typing progress over Socket.IO.
- [x] Reconnection support in the room/race flow.

### Scoring

- [x] Server-side calculation and persistence of race results.
- [x] Net WPM, raw WPM, accuracy, and race placement fields/results.

### Anti-Cheat

- [x] Typing-speed and keystroke timing anomaly checks.
- [x] Paste and other suspicious activity detection/flagging.
- [x] Admin review flow for anti-cheat flags.

Detection is heuristic and should not be treated as proof of cheating by itself.

### Leaderboard and Analytics

- [x] Daily and all-time leaderboards derived from saved race results.
- [x] User profile race statistics and history.
- [x] Race-activity heatmap/statistics.
- [ ] Per-keystroke accuracy heatmap backed by the server; the current client visualization uses browser-local data.

### Admin Features

- [x] Admin dashboard and role-protected admin APIs.
- [x] User, room, race, and anti-cheat flag views.
- [x] User status and role management endpoints.
- [x] Audit-log access for administrative activity.

### Bonus

- [x] Guest-to-registered account upgrade flow.
- [x] Health and CSRF-token endpoints.

## 6. Architecture

The React + Vite client uses Express REST endpoints for account, profile, leaderboard, and administration operations. Socket.IO carries authenticated room and race events. The Node.js server validates identity, manages room/race state, calculates scores on the server, and uses Mongoose models to persist accounts, rooms, races, keystrokes, results, guest sessions, refresh tokens, flags, and audit logs in MongoDB.

During a race, the client sends key and telemetry events through Socket.IO. The server checks the event against the active race and anti-cheat rules, broadcasts progress, calculates final statistics, and persists completed results before reporting successful completion. Active connections, timers, and live race coordination are runtime state and are not durable records.

```mermaid
flowchart TD
    A[React and Vite Client] -->|REST over HTTP| B[Express API]
    A <-->|Authenticated room and race events| C[Socket.IO]
    B --> D[Node.js Services]
    C --> D
    D --> E[JWT Authentication and RBAC]
    D --> F[Room and Race Management]
    D --> G[Scoring and Anti-Cheat]
    D --> H[Mongoose Models]
    H --> I[(MongoDB Atlas)]
    D --> J[Leaderboard, Profiles and Admin APIs]
    J --> B
```

Redis is not part of the running architecture. Runtime coordination is process-local, so a multi-instance deployment would need shared coordination/presence infrastructure and suitable Socket.IO scaling support.

## 7. Local Setup

### Prerequisites

- Node.js and npm compatible with the versions supported by the project packages.
- MongoDB Atlas access for persistent development, or MongoMemoryServer for isolated local development/tests.
- Git.

### Clone and configure the backend

From PowerShell:

```powershell
git clone https://github.com/codeWithAdarsh14/B-tech_ICP_IA_03.git
Set-Location B-tech_ICP_IA_03
Set-Location server
npm install
Copy-Item .env.example .env
```

Edit `server/.env` locally. Do not commit it. Set the required values from `.env.example`, including `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and the client/CORS origin configuration. The MongoDB URI should select the `typerace` database. Use your own Atlas database user and password; do not put credentials in source control.

### Start the backend

With `server` as the current directory:

```powershell
npm run dev
```

The standard development and production startup uses the configured MongoDB URI and connects before accepting requests. To start the production server script, use `npm start`.

An isolated in-memory local mode is available explicitly:

```powershell
npm run dev:local
```

This mode uses MongoMemoryServer unless `USE_REAL_MONGO` is explicitly enabled; it is ephemeral and its data is not a substitute for Atlas persistence.

### Seed an administrator (persistent configured database)

The `seed:admin` script reads the initial administrator credentials from environment variables. Set `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` (and optionally `ADMIN_SEED_USERNAME`) in the local server environment, then run:

```powershell
npm run seed:admin
```

The setup script is for controlled provisioning; public registration does not grant the administrator role.

### Start the frontend

In a second PowerShell window:

```powershell
Set-Location B-tech_ICP_IA_03\client
npm install
npm run dev
```

Open the local URL printed by Vite. In development, the Vite configuration proxies `/api` and `/socket.io` to the backend at `127.0.0.1:5000`; configure the backend port/origins consistently if changed.

### Tests and production build

```powershell
# From server/
npm test

# From client/
npm test
npm run build
```

Use the test configuration and isolated database provided by the project; do not point automated tests at production data.

## 8. Test Credentials

There is no shared production or hosted demo account documented in the repository. Create an administrator for a persistent local database using `seed:admin` and the `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, and optional `ADMIN_SEED_USERNAME` environment variables.

The explicit `dev:local` script provisions `admin@typerace.local` with the local-only password `AdminPass123` for its ephemeral MongoMemoryServer environment. These credentials are for local development only; do not use them with Atlas or production. No shared racer credentials are provided.

## 9. API Documentation

The routes below are registered by the server source. Authentication requirements are indicated by the route middleware; exact request bodies and response schemas are defined in the validation/controller code. API documentation is provided here and in the source files; no Swagger/OpenAPI or Postman collection was found.

### REST API

| Method | Endpoint | Purpose | Authentication |
|---|---|---|---|
| GET | `/api/v1/health` | Health check | Public |
| POST | `/api/v1/auth/register` | Register a racer | Public, rate limited/validated |
| POST | `/api/v1/auth/login` | Log in | Public, rate limited/validated |
| POST | `/api/v1/auth/logout` | Revoke/log out session | Authenticated session/CSRF as configured |
| POST | `/api/v1/auth/refresh` | Refresh tokens | Refresh credential/cookie as configured |
| POST | `/api/v1/auth/guest` | Create guest session | Public, validated |
| POST | `/api/v1/auth/forgot-password` | Request password reset | Public |
| POST | `/api/v1/auth/reset-password` | Complete password reset | Reset token |
| POST | `/api/v1/auth/change-password` | Change password | Authenticated racer |
| POST | `/api/v1/auth/guest/upgrade` | Upgrade guest identity | Authenticated guest |
| GET | `/api/v1/auth/me` | Current identity/profile | Authenticated |
| GET | `/api/v1/auth/csrf-token` | Obtain CSRF token | Cookie/session context as configured |
| GET | `/api/v1/stats/me` | Current user's statistics | Authenticated racer |
| GET | `/api/v1/stats/me/heatmap` | Current user's race activity | Authenticated racer |
| GET | `/api/v1/stats/profile/:userId` | Public/visibility-checked profile statistics | Optional authentication |
| GET | `/api/v1/stats/profile/:userId/heatmap` | Visibility-checked profile activity | Optional authentication |
| GET | `/api/v1/leaderboards/daily` | Daily leaderboard | Optional authentication |
| GET | `/api/v1/leaderboards/all-time` | All-time leaderboard | Optional authentication |
| GET | `/api/v1/leaderboards/:scope/rank/:userId` | User rank for supported scope | Optional authentication |
| GET | `/api/v1/admin/dashboard` | Dashboard metrics | Admin only |
| GET | `/api/v1/admin/users` | List/search users | Admin only |
| GET | `/api/v1/admin/users/:userId` | User detail | Admin only |
| PATCH | `/api/v1/admin/users/:userId/ban` | Ban user | Admin only |
| PATCH | `/api/v1/admin/users/:userId/unban` | Unban user | Admin only |
| PATCH | `/api/v1/admin/users/:userId/status` | Change account status | Admin only |
| PATCH | `/api/v1/admin/users/:userId/role` | Change account role | Admin only |
| GET | `/api/v1/admin/rooms` | List room records | Admin only |
| GET | `/api/v1/admin/races` | List race records | Admin only |
| GET | `/api/v1/admin/flags` | List anti-cheat flags | Admin only |
| GET | `/api/v1/admin/flags/:flagId` | Inspect a flag | Admin only |
| PATCH | `/api/v1/admin/flags/:flagId/review` | Review a flag | Admin only |
| PATCH | `/api/v1/admin/flags/:flagId/resolve` | Resolve a flag | Admin only |
| PATCH | `/api/v1/admin/flags/:flagId/dismiss` | Dismiss a flag | Admin only |
| GET | `/api/v1/admin/audit-logs` | Read administrative audit logs | Admin only |

Leaderboard and statistics routers also expose `/api/leaderboards` and `/api/stats` aliases. The admin router also has an `/api/admin` alias; the `/api/v1` form is shown above.

### Socket.IO events

Authenticate the Socket.IO connection using the token in the handshake (`auth.token` or the supported Authorization header). The server verifies the token and role/session before accepting protected events.

| Group | Client-to-server events | Server-to-client events |
|---|---|---|
| Connection/authentication | Socket connection with auth token; `time:ping` | `auth:verified`, `time:pong`; standard `connect`, `disconnect`, and `connect_error` events |
| Room | `room:quick`, `room:create`, `room:join`, `room:ready`, `room:leave` | `room:state` |
| Race | `race:keys`, `race:telemetry` | `race:start`, `race:progress`, `race:result`, `race:cancelled`, `race:persistence:error` |

## 10. Known Limitations

- No frontend/backend deployment URL or demo video is currently recorded in the repository.
- Redis is not integrated. In-memory live coordination is limited to a single backend process unless shared infrastructure and Socket.IO scaling are added.
- Anti-cheat checks use heuristics and require human review for flagged activity; they cannot conclusively establish misconduct.
- The per-key accuracy heatmap currently relies on browser-local data rather than persisted server-side keystroke visualization.
- An Artillery load-test scenario exists, but Artillery is not listed as an installed package and no load-test results are documented.
- No generated Swagger/OpenAPI specification or Postman collection was found.
