import { FirebaseError } from 'firebase/app';
import { signInWithEmailAndPassword, signOut as firebaseSignOut } from 'firebase/auth';
import { getFirebaseAuth } from '@/lib/firebase';

export async function signIn(email: string, password: string): Promise<void> {
  await signInWithEmailAndPassword(getFirebaseAuth(), email.trim(), password);
}

export async function signOut(): Promise<void> {
  await firebaseSignOut(getFirebaseAuth());
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  'auth/invalid-email': 'That email address is not valid.',
  'auth/missing-password': 'Enter your password.',
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/user-disabled': 'This account has been disabled. Contact your administrator.',
  'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
  'auth/network-request-failed':
    'No connection. Signing in needs internet once — after that StockSync works offline.',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
    'Firebase is misconfigured (invalid API key). Check apps/mobile/.env.',
};

export function describeAuthError(error: unknown): string {
  if (error instanceof FirebaseError) {
    return AUTH_ERROR_MESSAGES[error.code] ?? `Sign-in failed (${error.code}).`;
  }
  return 'Sign-in failed. Please try again.';
}
