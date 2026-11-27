# Architecture Decision Records (ADR)

This document captures the key architectural decisions made during the design of **StockSync**, including the engineering context, chosen solutions, and accepted trade-offs.

---

## ADR-001: Local SQLite + Custom Outbox Queue over Firestore Offline Persistence

- **Status:** Accepted
- **Date:** 2026-11

### Context
Firebase Firestore provides built-in offline caching for mobile clients. However, field inventory workflows require deterministic visibility into pending sync operations, complex local relational queries (filtering by barcode, category, and low-stock thresholds), and explicit error recovery when a server rejects an operation.

### Decision
Use `expo-sqlite` with Drizzle ORM as the local relational database, paired with a dedicated `sync_queue` table implementing the **Transactional Outbox Pattern**.

### Consequences
- **Pros:**
  - Full visibility into sync state (`PENDING`, `IN_PROGRESS`, `FAILED`), enabling a dedicated "Sync Center" UI for warehouse staff.
  - Fast, indexed relational queries and atomic local transactions (`items` + `stock_movements` + `sync_queue` committed together).
  - Decouples the mobile UI from the cloud vendor's SDK constraints.
- **Cons:**
  - Requires building and maintaining custom `push`/`pull` sync logic and schema migrations on the client.

---

## ADR-002: Immutable Delta Ledger for Stock Quantities vs. State Overwrite

- **Status:** Accepted
- **Date:** 2026-11

### Context
In an offline-first multi-user environment, two staff members may adjust the stock of the same SKU while disconnected. If clients send absolute stock values (e.g., *"set stock to 45"*), a standard Last-Write-Wins (LWW) strategy will silently overwrite one user's adjustment and corrupt inventory counts.

### Decision
Represent all stock changes as immutable **delta events** (e.g., `{ item_id: "123", delta: -5, reason: "SALE" }`) stored in `stock_movements`. The server applies deltas atomically inside Firestore Transactions to compute `current_stock`. Metadata fields (name, category, threshold) still use Last-Write-Wins based on `updated_at`.

### Consequences
- **Pros:**
  - Eliminates lost updates during concurrent offline edits.
  - Provides a built-in, tamper-evident audit trail of every stock movement (who, when, which device, and why).
- **Cons:**
  - Local `current_stock` is an optimistic projection until the next `pull` reconciles other devices' movements.
  - Requires handling negative stock edge cases gracefully (flagging discrepancies for audit rather than blocking physical warehouse operations).

---

## ADR-003: Node.js API Gateway Between Mobile Client and Firestore

- **Status:** Accepted
- **Date:** 2026-11

### Context
React Native apps can write directly to Firestore using client SDKs and Firestore Security Rules. However, complex batch validation, idempotency enforcement, cross-collection transactions, and reporting logic become difficult to test and maintain solely inside Security Rules.

### Decision
Route all write operations and sync endpoints through a dedicated **Node.js (TypeScript)** API layer using the Firebase Admin SDK, while authenticating requests with Firebase Auth ID Tokens (JWT).

### Consequences
- **Pros:**
  - Centralized business logic, strict Zod payload validation, and unit-testable transaction services.
  - Easy to extend with webhooks, push notification triggers (FCM), or ERP integrations in the future.
  - Prevents clients from bypassing idempotency or audit logging.
- **Cons:**
  - Introduces an additional service to deploy and monitor (e.g., Cloud Run, Render, or Railway).

---

## ADR-004: Client-Generated UUIDv4 & Idempotency Keys

- **Status:** Accepted
- **Date:** 2026-11

### Context
When creating items or stock movements offline, the client cannot wait for a server-generated primary key. Additionally, mobile networks frequently drop mid-request—causing the client to retry a `POST /sync/push` payload that the server already committed.

### Decision
Generate UUIDv4 identifiers on the mobile client for all entities and use `movement.id` directly as the Firestore document ID and idempotency key. Before applying a delta in a Firestore Transaction, the Node.js API checks if `stock_movements/{id}` already exists.

### Consequences
- **Pros:**
  - Enables immediate relational linking offline (creating a new product and logging its initial stock movement before ever going online).
  - Guarantees exactly-once processing semantics on the server even under flaky network retries.
- **Cons:**
  - UUIDv4 strings are slightly larger than auto-incrementing integers, though negligible at warehouse scale.

---

## ADR-005: Monorepo with Shared Validation Schemas

- **Status:** Accepted
- **Date:** 2026-11

### Context
Maintaining separate TypeScript interfaces and validation rules in both the React Native app and the Node.js backend frequently leads to runtime serialization bugs during sync payload evolution.

### Decision
Structure the repository as a monorepo (`apps/mobile`, `apps/api`, `packages/shared`) and define all sync DTOs and Zod schemas in `packages/shared`.

### Consequences
- **Pros:**
  - Compile-time type safety across the entire network boundary.
  - Single source of truth for API contracts and validation errors.
- **Cons:**
  - Requires slightly more initial Metro bundler configuration in Expo to resolve workspace packages.