# StockSync — Offline-First Field Inventory System

![React Native](https://img.shields.io/badge/React_Native-Expo-000020?logo=expo)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript)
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
- pnpm `>= 9.x`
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
```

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

**No Firebase project yet?** Tap **Continue as Demo Staff** on the sign-in screen. The app opens with 15 sample warehouse items, a 7-day movement history and a pre-filled sync queue (including two failed entries), all stored locally. Use **Settings → Simulate offline mode** to watch changes queue up and sync when you switch it back.

> UI phase: screens read data only through `apps/mobile/src/hooks/`, which are currently backed by an in-memory mock (`src/mocks/`). The Phase 1 SQLite layer (`src/db/`) stays migrated and tested, and replaces the mock behind the same hooks.

---

## Testing Offline Resilience

1. **Airplane Mode Workflow:** Disable connectivity on the simulator/device, create a new item, and perform 3 stock deductions. Confirm local stock updates immediately and `sync_queue` shows 4 pending items.
2. **Concurrent Conflict Test:** Using two devices in offline mode, deduct `-3` on Device A and `-2` on Device B from an item with `50` units. Reconnect both devices and verify Firestore settles at `45` with two distinct audit entries.
3. **Idempotency Verification:** Replay the exact same `/api/v1/sync/push` payload via cURL/Postman and confirm the API returns `200 OK` without modifying the stock count a second time.

---

## Future Improvements
- [ ] Background fetch sync when the app is terminated (`expo-background-fetch`).
- [ ] Role-Based Access Control (Admin vs. Warehouse Staff) using Firebase Custom Claims.
- [ ] CSV/PDF audit trail export for monthly warehouse reconciliation.

## License
MIT