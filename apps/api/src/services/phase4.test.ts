import { DEMO_CATALOG, LowStockReportResponseSchema } from '@stocksync/shared';
import { describe, expect, it } from 'vitest';
import { fakeClock, itemOp, itemPayload, movementOp } from '../test/fixtures';
import { seedDemoWarehouse } from './demo-seed';
import {
  createFcmLowStockNotifier,
  MemoryPushTokenStore,
  type AlertLogger,
  type LowStockAlert,
  type PushSender,
} from './low-stock-alerts';
import { MemorySyncStore } from './memory-sync-store';
import { ReportService } from './report-service';
import { SyncService } from './sync-service';

const DAY = 86_400_000;
const ctx = { uid: 'u', deviceId: 'd' };

function recordingNotifier() {
  const alerts: LowStockAlert[] = [];
  return { alerts, notifier: { notify: async (batch: readonly LowStockAlert[]) => void alerts.push(...batch) } };
}

const silentLog: AlertLogger & { lines: string[] } = {
  lines: [],
  info(_o, msg) {
    this.lines.push(`info:${msg}`);
  },
  warn(_o, msg) {
    this.lines.push(`warn:${msg}`);
  },
  debug(_o, msg) {
    this.lines.push(`debug:${msg}`);
  },
};

describe('low-stock alerts from synced movements', () => {
  it('alerts only on worsening transitions of committed movements, never on replays', async () => {
    const store = new MemorySyncStore();
    const { alerts, notifier } = recordingNotifier();
    const service = new SyncService(store, fakeClock().now, notifier);
    const item = itemPayload({ min_stock_threshold: 10 });
    await service.push([itemOp('CREATE', item), movementOp(item.id, 30)], ctx);

    const toLow = movementOp(item.id, -22); // 30 → 8: healthy → low
    await service.push([toLow], ctx);
    await service.push([toLow], ctx); // replay: ALREADY_APPLIED, no second alert
    await service.push([movementOp(item.id, -3)], ctx); // 8 → 5: low → low, no alert
    await service.push([movementOp(item.id, -5)], ctx); // 5 → 0: low → out
    await service.push([movementOp(item.id, 40)], ctx); // restock: no alert

    expect(alerts.map((a) => `${a.previousStatus}->${a.status}@${a.item.current_stock}`)).toEqual(['healthy->low@8', 'low->out@0']);
    expect(alerts[0]).toMatchObject({ uid: 'u', deviceId: 'd', movementId: toLow.payload.id });
  });

  it('one alert per crossing even when several devices race on the same item', async () => {
    const store = new MemorySyncStore();
    const { alerts, notifier } = recordingNotifier();
    const service = new SyncService(store, fakeClock().now, notifier);
    const item = itemPayload({ min_stock_threshold: 10 });
    await service.push([itemOp('CREATE', item), movementOp(item.id, 12)], ctx);
    await Promise.all([1, 2, 3].map((n) => service.push([movementOp(item.id, -1)], { uid: `u${n}`, deviceId: `d${n}` })));
    expect(alerts).toHaveLength(1); // 12 → 11 → 10 (crossing) → 9
    expect((await store.getItem(item.id))?.current_stock).toBe(9);
  });
});

describe('FCM low-stock notifier', () => {
  const alert = (): LowStockAlert => ({
    item: { ...itemPayload({ sku: 'PLB-0415', name: 'PTFE tape' }), current_stock: 7 },
    previousStatus: 'healthy',
    status: 'low',
    movementId: 'm',
    uid: 'u',
    deviceId: 'd',
  });

  it('is a graceful no-op while no device tokens are registered', async () => {
    let calls = 0;
    const sender: PushSender = { sendEachForMulticast: async () => ((calls += 1), { failures: [] }) };
    const log = { ...silentLog, lines: [] as string[] };
    await createFcmLowStockNotifier({ sender, tokens: new MemoryPushTokenStore(), log }).notify([alert()]);
    expect(calls).toBe(0);
    expect(log.lines).toEqual(['debug:low-stock alert skipped: no FCM device tokens registered']);
  });

  it('sends title/body/data to every token, prunes dead tokens and never throws', async () => {
    const tokens = new MemoryPushTokenStore();
    for (const t of ['good-token', 'dead-token']) await tokens.upsert({ token: t, uid: 'u', platform: 'android', device_id: t, updated_at: 1 });
    const sent: { tokens: string[]; title: string; sku: string }[] = [];
    const sender: PushSender = {
      sendEachForMulticast: async (batch, message) => {
        sent.push({ tokens: batch, title: message.title, sku: message.data.sku });
        return { failures: [{ token: 'dead-token', code: 'messaging/registration-token-not-registered' }] };
      },
    };
    const log = { ...silentLog, lines: [] as string[] };
    await createFcmLowStockNotifier({ sender, tokens, log }).notify([alert()]);
    expect(sent).toEqual([{ tokens: ['good-token', 'dead-token'], title: 'Low stock: PTFE tape', sku: 'PLB-0415' }]);
    expect((await tokens.list()).map((t) => t.token)).toEqual(['good-token']);

    const broken: PushSender = { sendEachForMulticast: () => Promise.reject(new Error('quota')) };
    await expect(createFcmLowStockNotifier({ sender: broken, tokens, log }).notify([alert()])).resolves.toBeUndefined();
    expect(log.lines.at(-1)).toBe('warn:low-stock alert could not be delivered');
  });
});

describe('ReportService.lowStock', () => {
  it('computes 7-day consumption velocity and days of cover from the ledger', async () => {
    const store = new MemorySyncStore();
    const clock = fakeClock(100 * DAY);
    const service = new SyncService(store, clock.now);
    const item = itemPayload({ sku: 'FST-0533', min_stock_threshold: 250 });
    const now = clock.peek();
    await service.push(
      [
        itemOp('CREATE', item),
        movementOp(item.id, 220, { createdAt: now - 20 * DAY }),
        movementOp(item.id, -35, { createdAt: now - 6.5 * DAY }),
        movementOp(item.id, -35, { createdAt: now - 1.5 * DAY }),
        movementOp(item.id, -500, { reason: 'AUDIT', createdAt: now - 30 * DAY }), // outside window
        movementOp(item.id, 500, { createdAt: now - 30 * DAY }),
      ],
      ctx,
    );
    const report = LowStockReportResponseSchema.parse(await new ReportService(store, () => now).lowStock());
    const [entry] = report.items;
    expect(entry).toMatchObject({ status: 'low', units_out: 70, velocity_per_day: 10, days_of_cover: 15 });
    expect(entry?.item.current_stock).toBe(150);
    expect(entry?.daily_out).toHaveLength(7);
  });
});

describe('demo seed (API side)', () => {
  it('seeds the 15 catalog items through the sync rules, stock reached only via movements; idempotent by SKU', async () => {
    const store = new MemorySyncStore();
    const service = new SyncService(store, fakeClock().now);
    const first = await seedDemoWarehouse(service, store, { now: 1_764_280_000_000 });
    expect(first.created).toHaveLength(15);
    expect(first.movements).toBeGreaterThan(100);

    const items = await store.activeItems();
    for (const row of DEMO_CATALOG) {
      const item = items.find((i) => i.sku === row.sku);
      expect(item?.current_stock, row.sku).toBe(row.stock);
      expect(item?.barcode ?? null).toEqual(row.ean12 ? expect.stringMatching(/^\d{13}$/) : null);
    }

    const again = await seedDemoWarehouse(service, store, { now: 1_764_280_000_000 });
    expect(again).toMatchObject({ created: [], movements: 0 });
    expect(again.skipped).toHaveLength(15);
    expect((await store.activeItems()).find((i) => i.sku === 'ELK-0042')?.current_stock).toBe(64);

    const report = await new ReportService(store, () => 1_764_280_000_000).lowStock();
    expect(report.items.map((e) => e.item.sku)).toContain('PLB-0322'); // ball valve: out of stock
  });
});
