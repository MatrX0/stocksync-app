import { UPLOAD_URL_TTL_MS, type UploadUrlRequest, type UploadUrlResponse } from '@stocksync/shared';
import { randomUUID } from 'node:crypto';
import type { FirebaseServices } from '../config/firebase';

/** Port over Cloud Storage signing so the route is testable offline. */
export interface UploadUrlSigner {
  signPut(objectPath: string, contentType: string, expiresAt: number): Promise<string>;
}

/** V4 signed URL: the holder may PUT exactly this object, with this Content-Type, until expiry. */
export function firebaseUploadUrlSigner(bucket: FirebaseServices['bucket']): UploadUrlSigner {
  return {
    async signPut(objectPath, contentType, expiresAt) {
      const [url] = await bucket.file(objectPath).getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: expiresAt,
        contentType,
      });
      return url;
    },
  };
}

const EXTENSION: Record<UploadUrlRequest['content_type'], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export async function createUploadUrl(
  signer: UploadUrlSigner,
  request: UploadUrlRequest,
  now: number,
): Promise<UploadUrlResponse> {
  // A fresh object name per upload: signed URLs can never overwrite an existing image.
  const objectPath = `items/${request.item_id}/${randomUUID()}.${EXTENSION[request.content_type]}`;
  const expiresAt = now + UPLOAD_URL_TTL_MS;
  const uploadUrl = await signer.signPut(objectPath, request.content_type, expiresAt);
  return {
    upload_url: uploadUrl,
    method: 'PUT',
    object_path: objectPath,
    content_type: request.content_type,
    expires_at: expiresAt,
  };
}
