import { randomUUID } from 'expo-crypto';
import { createMockBackend } from './mock-backend';

/** App-wide mock backend instance. Only src/hooks may import this. */
export const mockBackend = createMockBackend({
  generateId: randomUUID,
  now: Date.now,
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  autoSyncDelayMs: 2500,
  hydrateDelayMs: 450,
  syncLatencyMs: 1400,
});

void mockBackend.actions.hydrate();

export { DEMO_DEVICE_ID, DEMO_USER_ID } from './seed';
