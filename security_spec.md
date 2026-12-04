# Security Specification: ArahMarket (Currency Strength & Flow Monitor)

## Data & API Invariants
1. User profile `/user_profiles/{userId}`: only readable, creatable, updatable (immutable `userId` and `createdAt`), and deletable by the verified Google-authenticated user where `request.auth.uid == userId` and `email_verified == true`.
2. User settings `/user_settings/{userId}`: only accessible by owner `request.auth.uid == userId`. Stores strictly UI/watchlist preferences (never Telegram bot tokens or server API secrets).
3. Subcollections `/users/{userId}/journal/{entryId}`, `/users/{userId}/alerts/{alertId}`, and `/users/{userId}/pair_alerts/{alertId}`: strictly scoped to owner `request.auth.uid == userId`, enforcing document ID matching, strict field allowlists (`hasOnly`), field length bounds, and immutable `id`/`userId`/`createdAt`.
4. All `/api/telegram/*` management routes require a valid Firebase Auth ID Token (`RS256` verified against Google JWKs) AND verified owner email matching `ADMIN_EMAIL`.
5. Webhook ingestion (`POST /api/flow-monitor/webhook`, `POST /fm`) enforces constant-time `FLOW_API_KEY` comparison when configured; external worker URLs are validated against SSRF (HTTPS only, blocked private/loopback/metadata IP ranges and DNS rebinding).

## Dirty Dozen Payloads (Designed to Fail)
1. Write to `/user_profiles/{victimId}` from `attackerUid` -> `PERMISSION_DENIED`
2. Blanket collection group or root list queries without `userId` scoping -> `PERMISSION_DENIED`
3. Writing a user profile with `displayName` > 100 chars -> `PERMISSION_DENIED`
4. Creating a journal entry with `userId != request.auth.uid` or mismatched `id != entryId` -> `PERMISSION_DENIED`
5. Mutating immutable `createdAt` or `userId` during document `update` -> `PERMISSION_DENIED`
6. Storing unauthorized ghost fields (e.g. `role: "admin"`, raw `telegramBotToken`) in Firestore docs -> `PERMISSION_DENIED` (`hasOnly` check)
7. Calling `/api/telegram/auto-status` or `/api/telegram/auto-config` without Bearer ID token -> `401 UNAUTHORIZED`
8. Calling `/api/telegram/*` with a valid non-admin Google user token -> `403 FORBIDDEN`
9. Submitting `http://127.0.0.1:8080` or `https://169.254.169.254` as `workerUrl` -> `400 SSRF_BLOCKED`
10. Creating a streak alert with `streakCount < 1` or missing `timestamp` -> `PERMISSION_DENIED`
11. Injecting oversized `notes` (> 1000 chars) or `note` (> 200 chars) -> `PERMISSION_DENIED`
12. Path poisoning document IDs with slashes or special chars (`../admin`) -> `PERMISSION_DENIED`
