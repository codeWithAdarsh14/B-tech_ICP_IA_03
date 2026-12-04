# Competitive results and rankings

## Race finalization

The race server reconstructs typed input from persisted key batches and calculates final WPM, accuracy, errors, and placement. It finalizes immediately when every racer who joined the race completes the passage. A temporary disconnect does not remove a racer from that race. The race has a 120-second maximum duration from the synchronized start; unfinished racers then receive an `abandoned` result. The existing post-first-finisher deadline also remains in force. Missing key-batch sequences still receive the existing 2-second grace period before final persistence.

The finalizer is guarded in process, each race/player result has a unique database key, writes are upserted, and `race:result` is emitted only after race, room, and result persistence succeeds. The server rejects key progress after finalization begins. Persistent database failures emit `race:persistence:error` and retry up to three times.

## Ranking and score

Completed racers rank ahead of unfinished racers. Completed racers are ordered by completion time, net WPM, accuracy, and raw WPM. Equal verified standings share a competition rank (for example 1, 1, 3). Incomplete racers are ordered by passage progress, net WPM, and accuracy. User ID gives deterministic display ordering inside a tie, but does not break the shared rank.

For an unflagged completed player, score is `round(netWpm × 10 + accuracy + placementBonus)`, where the placement bonus is 100/50/25 for first/second/third and 0 otherwise. Abandoned or anti-cheat-flagged results receive zero score. Guests retain per-race results but are excluded from registered-user leaderboards and achievements.

## Persistence and APIs

Each participant has a durable `RaceResult` document keyed uniquely by race and player. It includes room and passage identifiers, rank, WPM, accuracy, typed/correct/incorrect character counts, errors, duration, score, completion state, avatar snapshot, and personal-best flags. The parent Race also retains embedded final standings. Existing leaderboard aggregations use RaceResult documents; all-time entries include totals, wins, best/average WPM, best accuracy, and score.

Authenticated users can call:

- `GET /api/v1/stats/me/history?page=1&limit=20`
- `GET /api/v1/stats/me/races/:raceId` (the caller must have participated in that race)
- `GET /api/v1/stats/me/achievements`
- Existing `GET /api/leaderboards/all-time?page=1&limit=20&search=username`

## Realtime events

- Client `race:keys`: sequenced key batches; the server validates participation and calculates progress.
- Server `race:start`: fresh race ID, passage, and synchronized start timestamp.
- Server `race:progress`: current server-calculated racer progress.
- Server `race:result`: final persisted standings and per-player reports, broadcast to the room.
- Server `race:persistence:error`: the server could not durably finalize yet and will retry or needs intervention.
- Client `room:ready` with `ready: true`: readies the current participant for another race in the same room; the existing `room:state` and `race:start` events synchronize the waiting and new-race states.

No separate client completion event is trusted or required; the server derives completion from accepted key batches.

Race history and achievement progress are derived from persisted race results. Achievement unlock documents are unique by user and achievement key, so repeated result handling cannot duplicate awards. Speed, accuracy, participation, win, streak, personal-best, and same-passage improvement achievements are calculated server-side.

## Race again

After results, a participant can ready up in the same room. The finished room transitions to waiting, all readiness is reset, and the existing minimum-player/all-connected-ready countdown starts a new Race document. Previous Race and RaceResult records are retained. The original host transfer behavior is preserved when a player leaves.

## Verification note

The race completion deadline and reconnect grace are process-local runtime behavior. A backend restart during a live race does not restore transient keystroke batches; only completed persisted race records survive. Multi-instance realtime coordination remains dependent on the existing Socket.IO deployment setup.
