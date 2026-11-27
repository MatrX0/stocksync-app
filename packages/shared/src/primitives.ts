import { z } from 'zod';

/** Client-generated UUIDv4. Used as primary key and idempotency key (ADR-004). */
export const UuidSchema = z.uuidv4();

/** Unix epoch milliseconds. All timestamps in SQLite and JSON payloads use this. */
export const EpochMsSchema = z.int().nonnegative();
export type EpochMs = z.infer<typeof EpochMsSchema>;
