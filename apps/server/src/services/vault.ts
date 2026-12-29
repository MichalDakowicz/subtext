import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { ProviderId } from '@subtext/shared';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG = { authTagLength: 16 };

/** Columns of `user_secrets`, in base64. */
export interface SealedSecret {
  readonly ciphertext: string;
  readonly iv: string;
  readonly auth_tag: string;
}

/** Whose secret it is. Bound into the encryption, so a row that is copied to somebody else does not open there. */
export interface SecretOwner {
  readonly userId: string;
  readonly provider: ProviderId;
}

const ownerData = ({ userId, provider }: SecretOwner) => Buffer.from(`${userId}:${provider}`);

export function sealSecret(masterKey: Buffer, owner: SecretOwner, secret: string): SealedSecret {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, masterKey, iv, TAG).setAAD(ownerData(owner));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    auth_tag: cipher.getAuthTag().toString('base64'),
  };
}

/** Null when it does not open: another master key, another owner, or a changed row. */
export function openSecret(masterKey: Buffer, owner: SecretOwner, sealed: SealedSecret): string | null {
  try {
    const decipher = createDecipheriv(ALGORITHM, masterKey, Buffer.from(sealed.iv, 'base64'), TAG)
      .setAAD(ownerData(owner))
      .setAuthTag(Buffer.from(sealed.auth_tag, 'base64'));
    return Buffer.concat([decipher.update(sealed.ciphertext, 'base64'), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
