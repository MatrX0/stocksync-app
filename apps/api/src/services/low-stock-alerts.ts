import type { Item, LowStockAlertData, PushPlatform, StockStatus } from '@stocksync/shared';

/**
 * A synced movement made an item's stock status worse (healthy → low, healthy/low → out).
 * Built from the *committed* transaction result, never from inside a (retryable) transaction.
 */
export interface LowStockAlert {
  item: Item;
  previousStatus: StockStatus;
  status: Exclude<StockStatus, 'healthy'>;
  movementId: string;
  /** Who / which device recorded the movement that crossed the threshold. */
  uid: string;
  deviceId: string;
}

/** Port: delivers low-stock alerts. Implementations must never throw into the sync path. */
export interface LowStockNotifier {
  notify(alerts: readonly LowStockAlert[]): Promise<void>;
}

export const noopNotifier: LowStockNotifier = { notify: async () => undefined };

// ---------------------------------------------------------------------------
// Push tokens (Firestore `push_tokens`)
// ---------------------------------------------------------------------------

export interface PushTokenRecord {
  token: string;
  uid: string;
  platform: PushPlatform;
  device_id: string;
  updated_at: number;
}

export interface PushTokenStore {
  upsert(record: PushTokenRecord): Promise<void>;
  list(): Promise<PushTokenRecord[]>;
  remove(tokens: readonly string[]): Promise<void>;
}

export class MemoryPushTokenStore implements PushTokenStore {
  private readonly tokens = new Map<string, PushTokenRecord>();
  async upsert(record: PushTokenRecord): Promise<void> {
    this.tokens.set(record.token, { ...record });
  }
  async list(): Promise<PushTokenRecord[]> {
    return [...this.tokens.values()].map((r) => ({ ...r }));
  }
  async remove(tokens: readonly string[]): Promise<void> {
    for (const token of tokens) this.tokens.delete(token);
  }
}

// ---------------------------------------------------------------------------
// FCM delivery
// ---------------------------------------------------------------------------

export interface PushMessage {
  title: string;
  body: string;
  data: LowStockAlertData;
}

/** Port over `firebase-admin/messaging` so delivery is testable offline. */
export interface PushSender {
  /** Returns the tokens that failed, with the FCM error code. */
  sendEachForMulticast(tokens: string[], message: PushMessage): Promise<{ failures: { token: string; code: string }[] }>;
}

/** FCM error codes meaning "this token will never work again" → prune it. */
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

/** FCM accepts at most 500 tokens per multicast. */
const FCM_MULTICAST_MAX = 500;

export interface AlertLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  debug(obj: object, msg: string): void;
}

export function describeAlert(alert: LowStockAlert): PushMessage {
  const { item, status } = alert;
  const title = status === 'out' ? `Out of stock: ${item.name}` : `Low stock: ${item.name}`;
  const body =
    status === 'out'
      ? `${item.sku} has ${item.current_stock} left. Restock needed.`
      : `${item.sku} is down to ${item.current_stock} (minimum ${item.min_stock_threshold}).`;
  return {
    title,
    body,
    data: {
      type: 'LOW_STOCK',
      item_id: item.id,
      sku: item.sku,
      status,
      current_stock: String(item.current_stock),
      min_stock_threshold: String(item.min_stock_threshold),
    },
  };
}

/**
 * Sends one FCM multicast per alert to every registered device token.
 * - No tokens registered yet → logs and returns (graceful no-op).
 * - Dead tokens are pruned; any other delivery error is logged, never thrown.
 */
export function createFcmLowStockNotifier(deps: { sender: PushSender; tokens: PushTokenStore; log: AlertLogger }): LowStockNotifier {
  return {
    async notify(alerts) {
      if (alerts.length === 0) return;
      try {
        const tokens = (await deps.tokens.list()).map((t) => t.token);
        if (tokens.length === 0) {
          deps.log.debug({ alerts: alerts.length }, 'low-stock alert skipped: no FCM device tokens registered');
          return;
        }
        const dead = new Set<string>();
        for (const alert of alerts) {
          const message = describeAlert(alert);
          for (let i = 0; i < tokens.length; i += FCM_MULTICAST_MAX) {
            const { failures } = await deps.sender.sendEachForMulticast(tokens.slice(i, i + FCM_MULTICAST_MAX), message);
            for (const failure of failures) {
              if (DEAD_TOKEN_CODES.has(failure.code)) dead.add(failure.token);
              else deps.log.warn({ code: failure.code, sku: alert.item.sku }, 'low-stock push delivery failed');
            }
          }
          deps.log.info({ sku: alert.item.sku, status: alert.status, devices: tokens.length }, 'low-stock alert sent');
        }
        if (dead.size > 0) await deps.tokens.remove([...dead]);
      } catch (error) {
        deps.log.warn({ err: error }, 'low-stock alert could not be delivered');
      }
    },
  };
}

/** `LOW_STOCK_ALERTS=log`: alerts only appear in the API log (no FCM). */
export function createLogLowStockNotifier(log: AlertLogger): LowStockNotifier {
  return {
    async notify(alerts) {
      for (const alert of alerts) log.info({ ...describeAlert(alert).data }, describeAlert(alert).title);
    },
  };
}
