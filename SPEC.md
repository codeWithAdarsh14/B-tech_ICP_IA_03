# TypeRace — Multiplayer Typing Arena

## Project Overview

TypeRace is a real-time multiplayer typing arena built as a B.Tech end-term project. Players can join public or private race rooms, compete against each other in synchronized typing races with live progress tracking, and view their profiles, race history, and global leaderboards. All scoring, timing, and anti-cheat validation are handled server-side to ensure fair play.

## Technology Stack

- **Frontend:** React + Vite
- **Backend:** Node.js + Express
- **Real-time Communication:** Socket.IO
- **Database:** MongoDB + Mongoose
- **Caching / Optional Pub-Sub:** Redis
- **Load Testing:** Artillery / YAML-based load test (`loadtest/race.yml`)

## Core Modules

### Client (`client/src/`)
- **`socket.js`**: Socket.IO client configuration and connection management.
- **`pages/` & `components/`**: Lobby, race arena, countdown, live progress track, user profile, and leaderboard views.
- **`hooks/`, `services/`, `store/`, `utils/`**: State management, API communication, custom hooks, and typing utilities.

### Server (`server/src/`)
- **Real-time Handlers (`realtime/`)**:
  - `rooms.handlers.js`: Public/private room creation, joining, leaving, and lobby updates.
  - `race.handlers.js`: Server-timestamp synchronized countdown, live keystroke/progress broadcasts, and race completion events.
- **Core Services (`services/`)**:
  - `room.manager.js`: In-memory/Redis-backed room lifecycle and participant management.
  - `scoring.service.js`: Server-side WPM, raw WPM, and accuracy calculations.
  - `anticheat.service.js`: Speed ceiling (`SPEED_CEILING_WPM`) checks, keystroke anomaly detection, and paste/bot prevention.
  - `leaderboard.service.js`: Global/daily rankings and user typing statistics aggregation.
- **API & Data Layer**:
  - `models/`, `controllers/`, `routes/`, `middlewares/`, `config/`, `utils/`: Authentication, user profiles, race history persistence, and Express middleware.
- **Scripts (`server/scripts/`)**:
  - `seed.js`: Database seeding for sample race prompts and test data.

## Planned Development Milestones

1. **Milestone 1 — Project Setup & Foundation**: Repository structure, environment configuration, database connection, and base Express/Vite scaffolding.
2. **Milestone 2 — Authentication & User Profiles**: User registration/login (JWT), profile endpoints, and race history schema.
3. **Milestone 3 — Room & Race Real-Time Engine**: Socket.IO room management (public/private), server-timestamp synchronized countdown, and live racer progress updates.
4. **Milestone 4 — Server-Side Scoring & Anti-Cheat**: Authoritative WPM/accuracy calculation and anti-cheat validation service.
5. **Milestone 5 — Leaderboards & Statistics**: Leaderboard aggregation, personal bests, and typing analytics.
6. **Milestone 6 — Frontend Arena & Polish**: Interactive race track UI, real-time caret/progress visualization, responsive layout, and load testing (`loadtest/race.yml`).
