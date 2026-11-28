import { and, eq, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  ItemInputSchema,
  type Item,
  type ItemInput,
  type ItemInputDraft,
  type ItemSyncPayload,
} from '@stocksync/shared';
import { items } from '../schema';
import type { RepositoryDeps, SyncDatabase } from '../types';
import { enqueueSyncOperation } from './sync-queue';

export class ItemNotFoundError extends Error {
  constructor(readonly itemId: string) {
    super(`Item ${itemId} does not exist or has been deleted`);
    this.name = 'ItemNotFoundError';
  }
}

export class DuplicateSkuError extends Error {
  constructor(readonly sku: string) {
    super(`An active item with SKU "${sku}" already exists`);
    this.name = 'DuplicateSkuError';
  }
}

/** ITEM sync payloads never include `current_stock` (Delta Ledger, ADR-002). */
function toSyncPayload({ current_stock: _localStock, ...payload }: Item): ItemSyncPayload {
  return payload;
}

/** Escapes LIKE wildcards so user input is matched literally. */
function likeContains(value: string): string {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function searchCondition(search: string | undefined): SQL | undefined {
  const term = search?.trim();
  if (!term) return undefined;
  const pattern = likeContains(term);
  return or(
    ...[items.name, items.sku, items.barcode, items.category].map(
      (column) => sql`${column} LIKE ${pattern} ESCAPE '\\'`,
    ),
  );
}

const editableFields = ['sku', 'barcode', 'name', 'category', 'min_stock_threshold'] as const;

function hasChanges(existing: Item, input: ItemInput): boolean {
  return editableFields.some((field) => existing[field] !== input[field]);
}

export function createItemRepository(deps: RepositoryDeps) {
  const { db, generateId, now } = deps;

  function findActive(tx: SyncDatabase, id: string): Item | undefined {
    return tx
      .select()
      .from(items)
      .where(and(eq(items.id, id), isNull(items.deleted_at)))
      .get();
  }

  function assertSkuAvailable(tx: SyncDatabase, sku: string, exceptId?: string): void {
    const clash = tx
      .select({ id: items.id })
      .from(items)
      .where(
        and(
          eq(items.sku, sku),
          isNull(items.deleted_at),
          exceptId ? ne(items.id, exceptId) : undefined,
        ),
      )
      .get();
    if (clash) throw new DuplicateSkuError(sku);
  }

  /** `updated_at` must strictly increase per item so LWW ordering survives clock skew. */
  function nextTimestamp(previous: number): number {
    return Math.max(now(), previous + 1);
  }

  /** Live-query builder for active (non-deleted) items, optionally filtered. */
  const activeItemsQuery = (search?: string) =>
    db
      .select()
      .from(items)
      .where(and(isNull(items.deleted_at), searchCondition(search)))
      .orderBy(sql`${items.name} COLLATE NOCASE`, items.sku);

  return {
    activeItemsQuery,

    list: (search?: string): Item[] => activeItemsQuery(search).all(),

    getById: (id: string): Item | undefined => findActive(db, id),

    /** Live-query builder for every item, soft-deleted included (outbox summaries). */
    everyItemQuery: () => db.select().from(items),

    /** Live-query builder for one active item (empty result once soft-deleted). */
    byIdQuery: (id: string) =>
      db
        .select()
        .from(items)
        .where(and(eq(items.id, id), isNull(items.deleted_at)))
        .limit(1),

    /**
     * Scanner lookup: exact barcode (indexed) or SKU, case-insensitive. Purely local —
     * a scan resolves in the same frame with no network dependency.
     */
    findByCode(code: string): Item | undefined {
      const value = code.trim();
      if (!value) return undefined;
      return db
        .select()
        .from(items)
        .where(
          and(isNull(items.deleted_at), or(eq(items.barcode, value), sql`${items.sku} = ${value} COLLATE NOCASE`)),
        )
        .orderBy(sql`${items.barcode} = ${value} DESC`)
        .limit(1)
        .get();
    },

    /** A random active barcode (powers "Simulate barcode scan" for testing without a camera). */
    sampleBarcode(): string | undefined {
      return (
        db
          .select({ barcode: items.barcode })
          .from(items)
          .where(and(isNull(items.deleted_at), isNotNull(items.barcode)))
          .orderBy(sql`random()`)
          .limit(1)
          .get()?.barcode ?? undefined
      );
    },

    /**
     * Creates an item with `current_stock = 0` and enqueues ITEM/CREATE atomically.
     * Opening stock is recorded later as a RESTOCK movement, never as an absolute count.
     */
    create(draft: ItemInputDraft): Item {
      const input = ItemInputSchema.parse(draft);
      return db.transaction((tx) => {
        assertSkuAvailable(tx, input.sku);
        const item: Item = {
          id: generateId(),
          ...input,
          current_stock: 0,
          version: 1,
          updated_at: now(),
          deleted_at: null,
        };
        tx.insert(items).values(item).run();
        enqueueSyncOperation(
          tx,
          { entity_type: 'ITEM', action: 'CREATE', payload: toSyncPayload(item) },
          deps,
        );
        return item;
      });
    },

    /** Updates metadata, bumps `version`, and enqueues ITEM/UPDATE atomically. No-op edits are skipped. */
    update(id: string, draft: ItemInputDraft): Item {
      const input = ItemInputSchema.parse(draft);
      return db.transaction((tx) => {
        const existing = findActive(tx, id);
        if (!existing) throw new ItemNotFoundError(id);
        if (!hasChanges(existing, input)) return existing;
        assertSkuAvailable(tx, input.sku, id);

        const updated: Item = {
          ...existing,
          ...input,
          version: existing.version + 1,
          updated_at: nextTimestamp(existing.updated_at),
        };
        tx.update(items)
          .set({ ...input, version: updated.version, updated_at: updated.updated_at })
          .where(eq(items.id, id))
          .run();
        enqueueSyncOperation(
          tx,
          { entity_type: 'ITEM', action: 'UPDATE', payload: toSyncPayload(updated) },
          deps,
        );
        return updated;
      });
    },

    /** Soft-deletes (sets `deleted_at`, never removes the row) and enqueues ITEM/DELETE atomically. */
    softDelete(id: string): Item {
      return db.transaction((tx) => {
        const existing = findActive(tx, id);
        if (!existing) throw new ItemNotFoundError(id);

        const timestamp = nextTimestamp(existing.updated_at);
        const deleted: Item = {
          ...existing,
          version: existing.version + 1,
          updated_at: timestamp,
          deleted_at: timestamp,
        };
        tx.update(items)
          .set({ version: deleted.version, updated_at: timestamp, deleted_at: timestamp })
          .where(eq(items.id, id))
          .run();
        enqueueSyncOperation(
          tx,
          { entity_type: 'ITEM', action: 'DELETE', payload: toSyncPayload(deleted) },
          deps,
        );
        return deleted;
      });
    },
  };
}

export type ItemRepository = ReturnType<typeof createItemRepository>;
