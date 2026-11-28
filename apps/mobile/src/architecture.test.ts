/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';

/**
 * Architectural guardrails (CLAUDE.md §3) enforced as tests, so a violation fails CI
 * instead of relying on review. Sources are read through Vite's import.meta.glob (raw),
 * which keeps Node typings out of the React Native project.
 */

const sources: Record<string, string> = {
  ...import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.ts'], { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../app/**/*.tsx', { query: '?raw', import: 'default', eager: true }),
};

const entries = Object.entries(sources);
const imports = (source: string) => [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');

describe('architecture guardrails', () => {
  it('scans the whole app', () => {
    expect(entries.length).toBeGreaterThan(50);
  });

  it('apps/mobile never imports a Firestore / Realtime Database client (no direct cloud writes)', () => {
    const offenders = entries
      .filter(([, source]) =>
        imports(source).some((spec) =>
          /^(firebase\/(firestore|database)|@firebase\/(firestore|database)|@react-native-firebase\/(firestore|database))/.test(
            spec,
          ),
        ),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it('only firebase/app and firebase/auth are used from the Firebase SDK', () => {
    const specs = new Set(entries.flatMap(([, source]) => imports(source)).filter((spec) => spec.startsWith('firebase')));
    expect([...specs].sort()).toEqual(['firebase/app', 'firebase/auth']);
  });

  it('screens and components reach data only through src/hooks (never src/db directly)', () => {
    const offenders = entries
      .filter(([path]) => /^\.\/(features|components)\//.test(path) || /^\.\.\/app\/(?!_layout\.tsx$)/.test(path))
      .filter(([, source]) => imports(source).some((spec) => spec.startsWith('@/db')))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
