# CLAUDE.md — StockSync (Offline-First Field Inventory Monorepo)

This file provides authoritative architectural rules, workspace conventions, and workflow instructions for Claude Code when working in this repository.

---

## 1. Project Overview

**StockSync** is an offline-first mobile inventory and barcode tracking system built as a TypeScript monorepo.

- **Mobile Client (`apps/mobile`):** React Native (Expo, Expo Router), TypeScript, `expo-sqlite` + Drizzle ORM, `expo-camera`, `@react-native-community/netinfo`, Zustand.
- **Sync API (`apps/api`):** Node.js, Fastify (or Express), TypeScript, Zod, Firebase Admin SDK.
- **Shared Contracts (`packages/shared`):** Shared Zod validation schemas, TypeScript DTOs, enums, and sync protocol types.
- **Cloud Infrastructure:** Firebase Auth (JWT + Custom Claims), Cloud Firestore (central source of truth), Firebase Storage (product images via Signed URLs).

### Authoritative Reference Docs
Always consult these files before making architectural changes:
1. `ARCHITECTURE_AND_ROADMAP.md` *(Turkish)* — System architecture, SQLite & Firestore schemas, API contracts, and 4-week phased roadmap.
2. `docs/ADR.md` — Architecture Decision Records explaining key trade-offs.
3. `README.md` — Project overview, setup, and offline resilience test scenarios.

---

## 2. Monorepo Structure

```text
stocksync-monorepo/
├── apps/
│   ├── mobile/                 # React Native (Expo)
│   │   ├── app/                # Expo Router screens
│   │   └── src/
│   │       ├── db/             # Drizzle schema, SQLite client, migrations, repositories
│   │       ├── sync/           # SyncEngine, NetInfo listener, Exponential Backoff queue
│   │       ├── features/       # scanner/, inventory/, sync-center/
│   │       └── components/     # Shared UI components
│   └── api/                    # Node.js Sync API
│       └── src/
│           ├── config/         # Firebase Admin SDK initialization
│           ├── middleware/     # Firebase JWT verification & RBAC (admin / staff)
│           ├── modules/        # sync/, items/, reports/
│           └── services/       # Firestore Transaction & Delta processors
├── packages/
│   └── shared/                 # Shared Zod schemas, DTO types, constants
└── docs/
    └── ADR.md                  # Architecture Decision Records
```

---

## 3. Non-Negotiable Architectural Guardrails

You **MUST** strictly enforce these rules across all phases:

1. **No Direct Firestore Writes from Mobile:**
   - `apps/mobile` **NEVER** writes directly to Cloud Firestore.
   - Local SQLite (`expo-sqlite` + Drizzle) is the **Single Source of Truth for the UI**.
   - All cloud mutations flow through `apps/api` (`POST /api/v1/sync/push`), which executes atomic Firestore Transactions via Firebase Admin SDK.

2. **Atomic Local Writes + Outbox Pattern:**
   - Every local mutation (`ITEM` create/update/delete or `MOVEMENT` create) must happen inside a single SQLite transaction that updates the target table(s) AND inserts a `PENDING` entry into `sync_queue`.
   - Never rely on in-memory queues; pending operations must survive app restarts.

3. **Delta Ledger for Stock Quantities (Never Overwrite Stock):**
   - Clients must **NEVER** send absolute stock counts (e.g., `current_stock: 45`) during sync.
   - Every stock adjustment must be an immutable `stock_movements` record with an integer `delta` (e.g., `-5`, `+20`) and a `reason` (`SALE`, `RESTOCK`, `DAMAGE`, `AUDIT`).
   - On the server, deltas are applied atomically inside a Firestore Transaction.

4. **Idempotency via Client-Generated UUIDv4:**
   - All entities (`items`, `stock_movements`, `sync_queue`) use client-generated UUIDv4 IDs.
   - `stock_movements.id` acts as the **idempotency key**. If `apps/api` receives a movement ID that already exists in Firestore, it must skip the stock mutation and return `200 OK` (already applied).

5. **Conflict Resolution Rules:**
   - **Stock counts:** Delta Ledger (additive, conflict-free).
   - **Item metadata (`name`, `category`, `barcode`, `min_stock_threshold`):** Last-Write-Wins (LWW) using `updated_at` epoch timestamps (ms).

6. **Soft Deletes Only:**
   - Never hard-delete `items`. Set `deleted_at` (epoch ms) so offline devices can reliably synchronize deletions via `/sync/pull`.

7. **Shared Contracts Only:**
   - Define all request/response DTOs, enums, and Zod schemas in `packages/shared`. Never duplicate type definitions between `apps/mobile` and `apps/api`.

---

## 4. Data & Sync Protocol Quick Reference

### Core Tables (SQLite) & Collections (Firestore)
- `items`: `id`, `sku` (unique), `barcode` (indexed), `name`, `category`, `current_stock`, `min_stock_threshold`, `version`, `updated_at`, `deleted_at`
- `stock_movements`: `id` (idempotency key), `item_id`, `delta`, `reason`, `user_id`, `device_id`, `created_at`, `synced_at`
- `sync_queue` *(mobile only)*: `id`, `entity_type` (`ITEM` | `MOVEMENT`), `action` (`CREATE` | `UPDATE` | `DELETE`), `payload` (JSON string), `status` (`PENDING` | `IN_PROGRESS` | `FAILED`), `retry_count`, `last_error`, `created_at`

### API Endpoints (`apps/api`, all require `Authorization: Bearer <Firebase_ID_Token>`)
- `POST /api/v1/sync/push` — Batch process `sync_queue` operations with Zod validation, idempotency checks, and Firestore Transactions.
- `GET /api/v1/sync/pull?since={epochMs}` — Return items and movements modified after `since` (including soft-deleted records).
- `POST /api/v1/items/upload-url` — Generate Firebase Storage Signed URL for item images.
- `GET /api/v1/sync/pull?item_ids=a,b` — Targeted reconcile pull (after a Sync Center discard); never advances the cursor.
- `GET /api/v1/reports/low-stock` — Items at or below `min_stock_threshold` (shared `stockStatus` rule), with 7-day velocity.
- `POST /api/v1/push-tokens` — Register an FCM token for low-stock alerts (`LOW_STOCK_ALERTS=fcm|log|off`).
- `GET /api/v1/audit/:itemId` — Full movement history for a specific item.

### Retry & Backoff Policy
- **5xx / Network errors:** Exponential backoff (`2s -> 4s -> 8s -> 16s -> 32s`). Max 5 retries before flagging as `FAILED`.
- **4xx Validation / Auth errors:** Do not retry automatically. Mark as `FAILED` with `last_error` and surface in the **Sync Center** screen.

---

## 5. Common Workspace Commands

Use `pnpm` as the package manager across the monorepo.

```bash
# Install all workspace dependencies
pnpm install

# Development servers
pnpm --filter api dev              # Start Node.js API in watch mode
pnpm --filter mobile start         # Start Expo dev server

# Type-checking (MUST pass before finishing any task)
pnpm -r typecheck                  # Or: pnpm --filter <pkg> exec tsc --noEmit

# Build shared package (if compiled output is used)
pnpm --filter @stocksync/shared build

# Tests & Linting (ESLint flat config: eslint.config.mjs at the root)
pnpm -r test
pnpm -r lint
pnpm verify                        # typecheck + lint + test, all packages

# Demo data on the server (emulator; add `-- --yes` for a real project)
pnpm --filter api seed:demo
```

---

## 6. Coding Standards & Conventions

- **TypeScript:** `strict: true` everywhere. Avoid `any`; use `unknown` + Zod parsing at system boundaries (API inputs, SQLite JSON payloads, external responses).
- **Timestamps:** Store and transmit timestamps as **Unix epoch milliseconds (`number`)** in SQLite and JSON payloads; convert to/from Firestore `Timestamp` only at the Firestore repository boundary.
- **Separation of Concerns:**
  - Mobile screens (`app/`) should remain thin. Keep database queries in `src/db/repositories/` and sync orchestration in `src/sync/`.
  - API routes (`modules/`) should validate inputs with Zod and delegate business/transaction logic to `services/`.
- **Error Handling:** Never swallow errors silently in `SyncEngine`. Always persist failure reasons to `sync_queue.last_error` so issues are observable in the UI.
- **Environment Secrets:** Never commit `.env` files or Firebase service account JSON keys. Maintain up-to-date `.env.example` files in both `apps/mobile` and `apps/api`.

---

## 7. Claude Code Workflow Rules

1. **Follow the Phased Roadmap:** Work strictly on the active phase requested by the user (Week 1: Infra & Local DB -> Week 2: Barcode & Outbox -> Week 3: Node.js Sync Engine -> Week 4: Resilience & Polish). Do not jump ahead and scaffold future phases unprompted.
2. **Plan Before Coding:** Before creating new modules or changing schemas, present a concise implementation plan and wait for confirmation if the change affects multiple packages.
3. **Verify Every Milestone:** After editing code, always run type-checking (`tsc --noEmit`) across affected packages and fix all errors before reporting completion.
4. **Update Docs on Schema Changes:** If a table column or API payload changes, update `packages/shared`, Drizzle migrations, and note the update in `ARCHITECTURE_AND_ROADMAP.md`.