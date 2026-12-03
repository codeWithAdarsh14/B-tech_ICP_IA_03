# Member 4 Features — Leaderboards, Analytics, Admin Moderation, Seeding & Testing

This document covers all full-stack features implemented by Member 4 on branch `feature/full-stack`. All modules are designed to remain decoupled from Members 1–3's files and integrate cleanly via route mounting and dependency injection.

---

## 1. Architecture & Integration Wiring

### Expected Mongoose Model Contracts
Member 4 services resolve `User`, `RaceResult`, `Flag`, and `Prompt` via `resolveModels()` (`server/src/utils/member4.helpers.js`), supporting either registered `mongoose.models` or dependency injection:

- **`User`**: `_id`, `username`, `displayName`, `avatarUrl`, `role` (`'user' | 'admin'`), `isAdmin`, `isProfilePublic`, `privacy: { showOnLeaderboard, showStats }`, `isBanned`, `isDeleted`, `isActive`
- **`RaceResult`**: `_id`, `raceId`, `userId`, `wpm`, `rawWpm`, `accuracy`, `wordsTyped`, `charactersTyped`, `durationMs`, `status` (`'completed' | 'abandoned'`), `completed`, `isFlagged`, `disqualified`, `isDeleted`, `completedAt`, `createdAt`
- **`Flag`**: `_id`, `userId`, `raceId`, `raceResultId`, `reason`, `severity` (`'low' | 'medium' | 'high' | 'critical'`), `status` (`'pending' | 'resolved' | 'dismissed'`), `details`, `metrics`, `reviewedBy`, `reviewedAt`, `resolutionNote`, `isDeleted`, `createdAt`, `updatedAt`
- **`Prompt`** *(used by seed script)*: `_id`, `difficulty`, `category`, `text`

### Mounting Routes in Express (`server/src/app.js`)
```js
const express = require('express');
const { createLeaderboardRouter } = require('./routes/leaderboard.routes');
const { createProfileStatsRouter } = require('./routes/profileStats.routes');
const { createAdminRouter } = require('./routes/admin.routes');

// Pass your existing optional/required JWT auth middlewares:
app.use('/api/leaderboards', createLeaderboardRouter({ express, optionalAuthMiddleware }));
app.use('/api/stats', createProfileStatsRouter({ express, optionalAuthMiddleware, authMiddleware }));
app.use('/api/admin', createAdminRouter({ express, authMiddleware, adminMiddleware }));
```

### Mounting Admin UI Pages in React (`client/src/App.jsx`)
```jsx
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { FlagReviewPage } from './pages/FlagReviewPage';

// Inside your router, pass the authenticated user and optional shared apiClient:
// <AdminDashboardPage user={currentUser} isAuthLoading={authLoading} apiClient={apiClient} />
// <FlagReviewPage user={currentUser} isAuthLoading={authLoading} apiClient={apiClient} />
```

---

## 2. Standard Response & Error Format

### Success Envelope
```json
{
  "success": true,
  "data": { ... }
}
```

### Error Envelope
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid \"page\" parameter: must be a positive integer"
  }
}
```

Common HTTP status codes:
- `200 OK` — Request succeeded
- `400 Bad Request` (`VALIDATION_ERROR`, `INVALID_ID`) — Invalid query/path/body parameter
- `401 Unauthorized` (`UNAUTHORIZED`) — Missing or invalid authentication
- `403 Forbidden` (`FORBIDDEN`) — Private profile access denied or missing admin privileges
- `404 Not Found` (`NOT_FOUND`) — Requested user or flag record not found
- `409 Conflict` (`CONFLICT`) — Attempting to re-review a flag that is already `resolved` or `dismissed`

---

## 3. Leaderboard Service & APIs

Service: `server/src/services/leaderboard.service.js`  
Controller: `server/src/controllers/leaderboard.controller.js`  
Router: `server/src/routes/leaderboard.routes.js`

### Ranking Rules
1. Only valid completed races are included:
   - `isFlagged !== true` and `disqualified !== true`
   - `completed !== false` and (`status === 'completed'` or `status` omitted)
   - `0 <= wpm <= SPEED_CEILING_WPM` (reads `process.env.SPEED_CEILING_WPM`, default `220`)
2. Each user's **best qualifying race** within the scope is selected (`wpm` desc, `accuracy` desc, `rawWpm` desc, `effectiveDate` asc).
3. Users with `isDeleted: true`, `isBanned: true`, `isActive: false`, `isProfilePublic: false`, or `privacy.showOnLeaderboard === false` are excluded.
4. Leaderboard sort order & tie-breaking:
   - `bestWpm` descending
   - `bestAccuracy` descending
   - `bestRawWpm` descending
   - `achievedAt` ascending (earlier achievement wins ties)
   - `userId` ascending (deterministic fallback)
5. Single MongoDB aggregation pipeline with `$lookup` + `$facet` avoids N+1 queries.

### Endpoints

#### `GET /api/leaderboards/daily`
- **Auth:** Public (optional JWT attaches `currentUser` rank).
- **Query Params:**
  - `date` (optional, `YYYY-MM-DD`, defaults to current UTC day)
  - `page` (optional integer `>= 1`, default `1`)
  - `limit` (optional integer `1..100`, default `20`)
  - `userId` (optional; defaults to authenticated `req.user` if present)
- **Response `data`:**
```json
{
  "scope": "daily",
  "date": "2026-12-03",
  "timezone": "UTC",
  "rankingRules": {
    "primary": "bestWpm (desc)",
    "tieBreakers": ["bestAccuracy (desc)", "bestRawWpm (desc)", "achievedAt (asc)", "userId (asc)"],
    "speedCeilingWpm": 220
  },
  "entries": [
    {
      "rank": 1,
      "user": { "userId": "seed_user_alice", "username": "alice_types", "displayName": "Alice Keys", "avatarUrl": null },
      "bestWpm": 112,
      "bestAccuracy": 98.4,
      "bestRawWpm": 118,
      "averageWpm": 112,
      "averageAccuracy": 98.4,
      "racesCompleted": 1,
      "achievedAt": "2026-12-03T10:15:00.000Z"
    }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1, "hasNextPage": false, "hasPrevPage": false },
  "currentUser": null
}
```

#### `GET /api/leaderboards/all-time`
- **Auth:** Public (optional JWT attaches `currentUser` rank).
- **Query Params:** `page`, `limit`, `userId` (same validation rules as daily).

#### `GET /api/leaderboards/:scope/rank/:userId`
- **Auth:** Public.
- **Path Params:** `scope` (`daily` | `all-time`), `userId`.
- **Query Params:** `date` (for `daily` scope).

---

## 4. Profile Statistics & Typing Heatmap APIs

Service: `server/src/services/profileStats.service.js`  
Controller: `server/src/controllers/profileStats.controller.js`  
Router: `server/src/routes/profileStats.routes.js`

### Privacy Rules
- Public profiles (`isProfilePublic !== false` and `privacy.showStats !== false`) are readable publicly with sanitized user metadata (`userId`, `username`, `displayName`, `avatarUrl` — never `email` or `passwordHash`).
- Private profiles are readable **only** by the profile owner or an authenticated administrator (`403 Forbidden` otherwise).

### Endpoints

#### `GET /api/stats/me` *(Auth Required)* & `GET /api/stats/profile/:userId`
- **Response `data`:**
```json
{
  "user": { "userId": "seed_user_alice", "username": "alice_types", "displayName": "Alice Keys", "avatarUrl": null },
  "statistics": {
    "totalRacesPlayed": 3,
    "totalRacesCompleted": 2,
    "completionRate": 66.67,
    "averageWpm": 108.5,
    "highestWpm": 112,
    "averageRawWpm": 114,
    "bestRawWpm": 118,
    "averageAccuracy": 97.8,
    "bestAccuracy": 98.4,
    "totalWordsTyped": 108,
    "totalCharactersTyped": 542,
    "totalTimeTypingSeconds": 60,
    "allTimeRank": 2,
    "dailyRank": 1,
    "lastRaceAt": "2026-12-03T10:15:00.000Z"
  }
}
```

#### `GET /api/stats/me/heatmap` *(Auth Required)* & `GET /api/stats/profile/:userId/heatmap`
- **Query Params:**
  - `days` (optional integer `1..730`, default `365`)
  - `startDate` & `endDate` (optional `YYYY-MM-DD`, max span `730` days, `startDate <= endDate`)
  - `timezone` (optional valid IANA timezone, default `'UTC'`)
- **Response `data`:**
```json
{
  "user": { "userId": "seed_user_alice", "username": "alice_types", "displayName": "Alice Keys", "avatarUrl": null },
  "range": { "startDate": "2026-11-27", "endDate": "2026-12-03", "timezone": "UTC", "totalDays": 7 },
  "summary": {
    "totalActivities": 3,
    "totalCompleted": 2,
    "activeDays": 2,
    "maxDailyCount": 2,
    "currentStreak": 1,
    "longestStreak": 1
  },
  "days": [
    { "date": "2026-11-27", "count": 0, "completedCount": 0, "averageWpm": 0, "wordsTyped": 0, "level": 0 },
    { "date": "2026-12-03", "count": 2, "completedCount": 1, "averageWpm": 112, "wordsTyped": 56, "level": 2 }
  ]
}
```

---

## 5. Admin Dashboard & Flag Review APIs

Service: `server/src/services/admin.service.js`  
Controller: `server/src/controllers/admin.controller.js`  
Router: `server/src/routes/admin.routes.js`

### Authorization
All `/api/admin/*` routes enforce fail-closed authentication and role verification (`enforceAuthenticatedAdmin` layered after `authMiddleware` and optional `adminMiddleware`):
- Unauthenticated requests return `401 Unauthorized`.
- Authenticated non-admin or banned/deleted accounts return `403 Forbidden`.
- Client-supplied headers or body flags (such as `x-admin`, `isAdmin`, `role`, or `reviewedBy`) are ignored; the server derives reviewer identity strictly from verified `req.user`.
- Reviewing a flag **only updates the flag record** and never deletes user accounts or race history.

### Endpoints
- **`GET /api/admin/dashboard`**
  - Query: `activeWindowDays` (`1..365`, default `7`), `activityLimit` (`1..50`, default `10`)
  - Returns `overview` (`users`, `races`, `flags`) and `recentActivity` (`recentRaces`, `recentFlags`).
- **`GET /api/admin/flags`**
  - Query: `status` (`pending` | `resolved` | `dismissed`), `severity` (`low` | `medium` | `high` | `critical`), `reason`, `page`, `limit`.
- **`GET /api/admin/flags/:flagId`**
  - Returns detailed flag record with sanitized `targetUser`, `reviewer`, and `raceSummary`.
- **`PATCH /api/admin/flags/:flagId/review`**
  - Body: `{ action: "resolve" | "dismiss", resolutionNote?: string }` (or `{ status: "resolved" | "dismissed", resolutionNote?: string }`).
- **`PATCH /api/admin/flags/:flagId/resolve`**
  - Body: `{ resolutionNote?: string }`.
- **`PATCH /api/admin/flags/:flagId/dismiss`**
  - Body: `{ resolutionNote?: string }`.

---

## 6. Frontend Admin & Flag Review UI

Files:
- `client/src/services/adminApi.js`
- `client/src/components/admin/AdminGuard.jsx`
- `client/src/components/admin/StatCard.jsx`
- `client/src/components/admin/FlagList.jsx`
- `client/src/components/admin/FlagDetailModal.jsx`
- `client/src/pages/AdminDashboardPage.jsx`
- `client/src/pages/FlagReviewPage.jsx`
- `client/src/styles/admin.css`

All views handle loading, empty, error, and responsive states and guard rendering with `AdminGuard`.

---

## 7. Database Seeding Script

File: `server/scripts/seed.js`

Run against configured `MONGO_URI` (from `server/.env` or environment):
```bash
node server/scripts/seed.js
```
Optionally override the local development seed password:
```bash
SEED_DEV_PASSWORD="local-dev-password" node server/scripts/seed.js
```
Behavior:
- Seeds 5 sample users (3 public racers, 1 private racer, 1 local dev admin), 3 typing prompts, 7 race results across multiple UTC dates (including 1 flagged result), and 3 moderation flags (`pending`, `resolved`, `dismissed`).
- Safe and idempotent: checks deterministic `seedKey` / `username` before inserting, never duplicates records on rerun, and never deletes existing database records.

---

## 8. Load Testing

File: `loadtest/race.yml`

Run with Artillery once the server is running on port `5000`:
```bash
npx artillery run loadtest/race.yml
```
Target a different host/port:
```bash
npx artillery run --target http://localhost:5000 loadtest/race.yml
```
Configuration summary:
- Phases: 15s warmup (`2` req/s), 30s sustained (`5 -> 10` req/s), 10s cooldown (`2` req/s).
- Scenarios: HTTP read flow for daily/all-time leaderboards + profile stats + heatmap (`weight: 4`), and Socket.IO race lifecycle simulation (`weight: 6`).
- Thresholds (`ensure`): `p95 <= 500ms`, `p99 <= 1000ms`, `maxErrorRate <= 1%`.

---

## 9. Integration Testing

Files:
- `server/tests/member4.integration.test.js`
- `server/tests/helpers/testHarness.js`

Run all Member 4 integration tests using Node.js built-in test runner (Node 22+):
```bash
node --test server/tests/member4.integration.test.js
```
