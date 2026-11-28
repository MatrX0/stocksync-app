# StockSync — Offline-First Field Inventory System

![React Native](https://img.shields.io/badge/React_Native-Expo-000020?logo=expo)
![TypeScript](https://img.shields.io/badge/TypeScript-6.x-3178C6?logo=typescript)
![Node.js](https://img.shields.io/badge/Node.js-Fastify-339933?logo=nodedotjs)
![Firebase](https://img.shields.io/badge/Firebase-Auth_%26_Firestore-FFCA28?logo=firebase)
![SQLite](https://img.shields.io/badge/SQLite-Drizzle_ORM-003B57?logo=sqlite)

**StockSync** is a resilient, offline-first mobile inventory and barcode tracking system built for warehouses and field teams operating in unreliable network environments. Instead of treating offline support as an afterthought, the mobile client operates against a local SQLite database as its primary source of truth and synchronizes mutations through an idempotent, delta-based Node.js sync engine.

---

## Key Engineering Highlights

- **True Offline-First UX:** Zero network blocking. Barcode scans, item lookups, and stock adjustments write directly to local SQLite (`expo-sqlite` + Drizzle ORM) with instant Optimistic UI updates.
- **Outbox Pattern & Auto-Sync:** Every local mutation is atomically recorded in a persistent `sync_queue` table. A background engine monitors network state via `NetInfo` and flushes batches with Exponential Backoff.
- **Conflict-Free Stock Accounting (Delta Ledger):** Stock quantities are never overwritten with absolute values. Devices emit immutable delta movements (e.g., `-5`, `+12`), which the Node.js server applies atomically inside Firestore Transactions.
- **Idempotent Sync API:** Every operation carries a client-generated UUIDv4 idempotency key, guaranteeing that retried network requests never double-count inventory adjustments.
- **Shared Contract Monorepo:** TypeScript DTOs and Zod validation schemas are shared between the React Native client and the Node.js API to eliminate contract drift.
- **Sync Center with server reconciliation:** Failed outbox entries show the server's exact error and why they failed (rejected / retries exhausted / invalid on device). **Retry** or **Discard**; a discard re-reads that item's server copy through a targeted `/sync/pull?item_ids=…`, so the device converges on what the server holds, even if the discard happened offline.
- **Low-stock intelligence:** `GET /api/v1/reports/low-stock` (items at or below their minimum, 7-day consumption velocity, days of cover) and an FCM push hook when a synced movement crosses the threshold. The app's **Low stock** tab works offline from SQLite and cross-checks itself against the server report when online.

---

## System Architecture

```mermaid
flowchart LR
    A["React Native (Expo)<br/>Barcode & UI"] -->|Read/Write| B[("Local SQLite<br/>(Drizzle ORM)")]
    B -->|Atomic Outbox| C["Sync Engine<br/>(NetInfo + Backoff)"]
    C -->|POST /sync/push<br/>GET /sync/pull| D["Node.js API<br/>(JWT + Zod + Idempotency)"]
    D -->|Atomic Transactions| E[("Cloud Firestore")]
    D -.->|Verify Token| F["Firebase Auth"]
```

For detailed rationale behind major engineering trade-offs (e.g., why SQLite + Outbox instead of Firestore's built-in cache), see the [Architecture Decision Records (`docs/ADR.md`)](./docs/ADR.md).


## Monorepo Structure

```text
stocksync-monorepo/
├── apps/
│   ├── mobile/          # React Native (Expo), SQLite, Camera, Sync Engine
│   └── api/             # Node.js, Fastify, Firebase Admin SDK, Sync Endpoints
├── packages/
│   └── shared/          # Shared Zod validation schemas & TypeScript types
└── docs/
    └── ADR.md           # Architecture Decision Records
```

---

## Getting Started

### Prerequisites
- Node.js `>= 20.x`
- pnpm 12 (pinned via `packageManager` in the root `package.json`; `corepack enable pnpm` installs it)
- Expo CLI & iOS Simulator / Android Emulator (or Expo Go)
- A Firebase project with **Authentication (Email/Password)** and **Cloud Firestore** enabled

### 1. Clone & Install
```bash
git clone https://github.com/<your-username>/stocksync-monorepo.git
cd stocksync-monorepo
pnpm install
```

### 2. Environment Variables

Create `apps/api/.env`:
```env
PORT=4000
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=your-service-account-email
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
# Low-stock push alerts: fcm (default; no-op until device tokens are registered) | log | off
LOW_STOCK_ALERTS=fcm
```
Instead of `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` you can save the downloaded key as `apps/api/service-account.json` (gitignored) and set `GOOGLE_APPLICATION_CREDENTIALS=./service-account.json`. It is loaded with `cert()`, so tokens and signed URLs are signed locally (no IAM Credentials API needed).

Deploy the Firestore rules and the composite index once per project: `npx firebase-tools deploy --only firestore` (uses `.firebaserc`).

Create `apps/mobile/.env`:
```env
EXPO_PUBLIC_API_URL=http://localhost:4000/api/v1
EXPO_PUBLIC_FIREBASE_API_KEY=your-web-api-key
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
EXPO_PUBLIC_FIREBASE_PROJECT_ID=your-project-id
EXPO_PUBLIC_FIREBASE_APP_ID=1:000000000000:web:0000000000000000000000
```

Both apps ship a commented `.env.example` — copy it to `.env` and fill in real values.

> No global pnpm? Run `corepack enable pnpm` once (or prefix commands with `corepack pnpm`); the pinned version comes from `packageManager` in the root `package.json`.

After changing `apps/mobile/src/db/schema.ts`, regenerate migrations with `pnpm --filter mobile db:generate`.

### 3. Run Locally
```bash
# Start Node.js Sync API
pnpm --filter api dev

# Start React Native (Expo) client
pnpm --filter mobile start
```

On a phone, `EXPO_PUBLIC_API_URL` must use your computer's LAN IP (e.g. `http://192.168.1.20:4000/api/v1`), not `localhost`.

**No Firebase project yet?** Tap **Continue as Demo Staff** on the sign-in screen, then **Settings → Load sample warehouse** (15 items with EAN-13 barcodes and a week of history) into the local SQLite database. Demo sessions never talk to the API: every scan and stock change is a real local write, and the outbox simply stays on the device.

**Signed in with a real account?** Seed the same 15-item warehouse on the server, then tap **Sync now** in the app:
```bash
pnpm --filter api seed:demo              # with FIRESTORE_EMULATOR_HOST set (emulators)
pnpm --filter api seed:demo -- --yes     # against a real Firebase project (asks for --yes on purpose)
```
The seed goes through the real sync rules (stock is reached only via movements), skips SKUs that already exist, and refuses to run with `NODE_ENV=production`.

**Testing offline on an emulator:** **Settings → Simulate offline mode** makes the app behave exactly as in Airplane Mode (the SyncEngine sees no connection) without turning off your computer's Wi-Fi. The switch survives app restarts; turning it off triggers an immediate sync, like a real reconnect.

**Signed in with a real account**, the SyncEngine pushes the outbox and pulls server changes automatically: on launch, on reconnect, when the app returns to the foreground, a few seconds after each local change, and from **Sync queue → Sync now**. Transient failures retry after 2 → 4 → 8 → 16 s; after 5 failed attempts an entry is marked FAILED with its error.

### 4. Local Firebase emulators (no cloud project needed)
```bash
# Terminal 1 — Firestore + Auth emulators (needs Java 21 and firebase-tools)
pnpm --filter api dev:emulator

# Terminal 2 — API against the emulators
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
FIREBASE_PROJECT_ID=demo-stocksync-test pnpm --filter api dev
```

### 5. Tests & Linting
```bash
pnpm verify                           # typecheck + lint + test, every package (same as the three lines below)
pnpm -r typecheck
pnpm -r lint                          # ESLint (typescript-eslint, React hooks rules for the app)
pnpm -r test                          # all unit/integration tests (API uses an in-memory Firestore stand-in)
pnpm --filter api test:emulator       # the same API suite against the real Firestore emulator

# End-to-end: two simulated devices ↔ real API ↔ emulators (stack from step 4 on PORT=4100)
STOCKSYNC_E2E_API_URL=http://127.0.0.1:4100/api/v1 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
pnpm --filter mobile exec vitest run src/sync/e2e.test.ts
```

> Windows: `firebase emulators:exec` can leave the Java emulator running after it exits ("port taken" on the next run). Stop the leftover `java` process listening on 8080/9099.

Firestore Security Rules (`firestore.rules`) deny all client access: only the API (Admin SDK) reads and writes Firestore.

---

## Testing Offline Resilience

1. **Airplane Mode Workflow:** Disable connectivity on the simulator/device, create a new item, and perform 3 stock deductions. Confirm local stock updates immediately and `sync_queue` shows 4 pending items.
2. **Concurrent Conflict Test:** Using two devices in offline mode, deduct `-3` on Device A and `-2` on Device B from an item with `50` units. Reconnect both devices and verify Firestore settles at `45` with two distinct audit entries.
3. **Idempotency Verification:** Replay the exact same `/api/v1/sync/push` payload via cURL/Postman and confirm the API returns `200 OK` without modifying the stock count a second time.
4. **Sync Center (failed changes):** A change the server rejects lands in **Sync → Failed** with the server's exact error. **Retry** resends it unchanged (with a fresh budget of automatic attempts); **Discard** drops it, reverses an unsynced stock movement locally, and re-syncs that item from the server (`/sync/pull?item_ids=…`). An item the server never accepted is removed from the device once nothing else is queued for it. Covered end-to-end by `src/sync/e2e.test.ts`.
5. **Low-stock alert:** Push a sale that takes an item to or below `min_stock_threshold`. `GET /api/v1/reports/low-stock` lists it with its 7-day velocity; with `LOW_STOCK_ALERTS=log` the API logs `Low stock: <item>`; with `fcm` it is sent to every token registered via `POST /api/v1/push-tokens` (a no-op while none are registered).

## API Endpoints

All under `/api/v1`, all require `Authorization: Bearer <Firebase ID token>`.

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/sync/push` | Batch outbox operations: Zod validation, idempotency, one Firestore transaction each |
| `GET` | `/sync/pull?since=&limit=` | Items + movements changed since the cursor (soft deletes included) |
| `GET` | `/sync/pull?item_ids=a,b` | Targeted reconcile pull: server copy of exactly these items; cursor unchanged |
| `GET` | `/reports/low-stock` | Items at or below their minimum, 7-day consumption velocity, days of cover |
| `POST` | `/push-tokens` | Register an FCM device token for low-stock alerts |
| `GET` | `/audit/:itemId` | Full movement history of one item |
| `POST` | `/items/upload-url` | Signed URL for an item image upload |
| `GET` | `/me` | Verified uid and role |

---

## Future Improvements
- [ ] Register the device's FCM token from the app (`expo-notifications` + native FCM credentials) via the existing `POST /api/v1/push-tokens`.
- [ ] Background fetch sync when the app is terminated (`expo-background-fetch`).
- [ ] Role-Based Access Control (Admin vs. Warehouse Staff) using Firebase Custom Claims.
- [ ] CSV/PDF audit trail export for monthly warehouse reconciliation.

## License
Source-available, **non-commercial** license. All rights reserved by the author.
You may view, fork and run the code for personal, educational or evaluation purposes, but commercial use, redistribution and publishing derivative apps are not allowed without written permission. See [LICENSE](LICENSE) for the full terms.