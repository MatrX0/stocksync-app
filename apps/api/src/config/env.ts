import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== '' ? value : undefined));

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    FIREBASE_PROJECT_ID: z.string().min(1).default('demo-stocksync'),
    FIREBASE_CLIENT_EMAIL: optionalString,
    /** Service-account key; literal `\n` sequences (as stored in .env files) are unescaped. */
    FIREBASE_PRIVATE_KEY: optionalString.transform((key) => key?.replace(/\\n/g, '\n')),
    FIREBASE_STORAGE_BUCKET: optionalString,

    // Read by the Admin SDK itself; validated here so misconfiguration is visible at boot.
    FIRESTORE_EMULATOR_HOST: optionalString,
    FIREBASE_AUTH_EMULATOR_HOST: optionalString,
    FIREBASE_STORAGE_EMULATOR_HOST: optionalString,
  })
  .superRefine((env, ctx) => {
    const hasKey = env.FIREBASE_CLIENT_EMAIL !== undefined && env.FIREBASE_PRIVATE_KEY !== undefined;
    const usesEmulators = env.FIRESTORE_EMULATOR_HOST !== undefined;
    if (env.NODE_ENV === 'production' && !hasKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['FIREBASE_PRIVATE_KEY'],
        message: 'Production requires FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (service account)',
      });
    }
    if (env.NODE_ENV === 'production' && usesEmulators) {
      ctx.addIssue({ code: 'custom', path: ['FIRESTORE_EMULATOR_HOST'], message: 'Emulators must not be used in production' });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
