import { PushPlatformSchema } from '@stocksync/shared';
import { createHash } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { Messaging } from 'firebase-admin/messaging';
import type { PushSender, PushTokenRecord, PushTokenStore } from './low-stock-alerts';

export const PUSH_TOKENS_COLLECTION = 'push_tokens';

/** FCM tokens may be long and contain ':'; a hash is a safe, stable document id. */
const docId = (token: string) => createHash('sha256').update(token).digest('hex');

/** `/push_tokens/{sha256(token)}`: token, uid, platform, device_id, updated_at. Admin SDK only. */
export class FirestorePushTokenStore implements PushTokenStore {
  constructor(private readonly db: Firestore) {}

  private collection() {
    return this.db.collection(PUSH_TOKENS_COLLECTION);
  }

  async upsert(record: PushTokenRecord): Promise<void> {
    await this.collection()
      .doc(docId(record.token))
      .set({ ...record, updated_at: Timestamp.fromMillis(record.updated_at) });
  }

  async list(): Promise<PushTokenRecord[]> {
    const snap = await this.collection().get();
    return snap.docs.flatMap((doc) => {
      const data = doc.data();
      const platform = PushPlatformSchema.safeParse(data.platform);
      if (typeof data.token !== 'string' || !platform.success) return []; // untrusted at the boundary
      return [
        {
          token: data.token,
          uid: String(data.uid ?? ''),
          platform: platform.data,
          device_id: String(data.device_id ?? ''),
          updated_at: data.updated_at instanceof Timestamp ? data.updated_at.toMillis() : 0,
        },
      ];
    });
  }

  async remove(tokens: readonly string[]): Promise<void> {
    const batch = this.db.batch();
    for (const token of tokens) batch.delete(this.collection().doc(docId(token)));
    await batch.commit();
  }
}

export function firebasePushSender(messaging: Messaging): PushSender {
  return {
    async sendEachForMulticast(tokens, message) {
      const response = await messaging.sendEachForMulticast({
        tokens,
        notification: { title: message.title, body: message.body },
        data: message.data,
        android: { priority: 'high', notification: { channelId: 'low-stock' } },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      return {
        failures: response.responses.flatMap((r, i) =>
          r.success ? [] : [{ token: tokens[i] ?? '', code: r.error?.code ?? 'unknown' }],
        ),
      };
    },
  };
}
