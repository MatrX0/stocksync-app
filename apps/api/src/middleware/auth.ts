import { UserRoleSchema, type UserRole } from '@stocksync/shared';
import type { Auth } from 'firebase-admin/auth';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';

export interface AuthUser {
  uid: string;
  email: string | null;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by `authenticate` on every /api/v1 route. */
    user: AuthUser;
  }
}

export interface VerifiedToken {
  uid: string;
  email?: string | undefined;
  /** Decoded claims, including Custom Claims such as `role`. */
  claims: Record<string, unknown>;
}

/** Port over Firebase Auth so the middleware is testable without network calls. */
export interface TokenVerifier {
  verify(idToken: string): Promise<VerifiedToken>;
}

export function firebaseTokenVerifier(auth: Auth): TokenVerifier {
  return {
    async verify(idToken) {
      const decoded = await auth.verifyIdToken(idToken);
      return { uid: decoded.uid, email: decoded.email, claims: decoded };
    },
  };
}

/** `role` Custom Claim → role. Missing or unknown values fall back to least privilege. */
export function roleFromClaims(claims: Record<string, unknown>): UserRole {
  const parsed = UserRoleSchema.safeParse(claims.role);
  return parsed.success ? parsed.data : 'staff';
}

function unauthorized(reply: FastifyReply, message: string) {
  return reply
    .code(401)
    .header('WWW-Authenticate', 'Bearer realm="stocksync"')
    .send({ error: 'unauthorized', message });
}

/** Verifies `Authorization: Bearer <Firebase ID token>` and attaches `request.user`. */
export function createAuthenticate(verifier: TokenVerifier): preHandlerAsyncHookHandler {
  return async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers.authorization;
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) {
      return unauthorized(reply, 'Missing Authorization: Bearer <Firebase ID token> header');
    }
    try {
      const token = await verifier.verify(match[1]);
      request.user = { uid: token.uid, email: token.email ?? null, role: roleFromClaims(token.claims) };
    } catch (error) {
      request.log.info({ err: error }, 'id token rejected');
      return unauthorized(reply, 'Invalid or expired ID token');
    }
  };
}

/** Restricts a route to the given roles (403 otherwise). Use after `authenticate`. */
export function requireRole(...roles: UserRole[]): preHandlerAsyncHookHandler {
  return async function checkRole(request: FastifyRequest, reply: FastifyReply) {
    if (!roles.includes(request.user.role)) {
      return reply.code(403).send({ error: 'forbidden', message: `Requires role: ${roles.join(' or ')}` });
    }
  };
}
