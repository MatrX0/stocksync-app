import type { Persistence, ReactNativeAsyncStorage } from 'firebase/auth';

/**
 * At runtime Metro resolves `firebase/auth` -> `@firebase/auth` via its "react-native"
 * export condition, whose bundle exports `getReactNativePersistence`. The package's
 * public typings (picked first through the "types" condition) omit it, so declare it here.
 */
declare module 'firebase/auth' {
  export function getReactNativePersistence(storage: ReactNativeAsyncStorage): Persistence;
}
