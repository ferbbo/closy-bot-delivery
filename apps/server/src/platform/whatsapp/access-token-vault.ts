import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1:';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Seals the access token that each restaurant has in Meta, for `restaurants.whatsapp_token_encrypted`.
 * The restaurant is part of the seal: the token of one does not open in the row of another.
 */
export class AccessTokenVault {
  private readonly key: Buffer;

  /** The secret is CREDENTIALS_ENCRYPTION_KEY. It may have any length: the key comes from it. */
  constructor(secret: string) {
    this.key = scryptSync(secret, 'closy:whatsapp-access-token', KEY_BYTES);
  }

  /** Base64 of the initialization vector, the authentication tag and the encrypted token. */
  seal(restaurantId: string, accessToken: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(restaurantId));
    const encrypted = Buffer.concat([cipher.update(accessToken, 'utf8'), cipher.final()]);
    return VERSION + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }

  /** Undefined if there is no token, or if this key did not seal it for this restaurant. */
  open(restaurantId: string, sealed: string | null): string | undefined {
    if (!sealed?.startsWith(VERSION)) {
      return undefined;
    }
    const bytes = Buffer.from(sealed.slice(VERSION.length), 'base64');
    if (bytes.length <= IV_BYTES + TAG_BYTES) {
      return undefined;
    }
    const iv = bytes.subarray(0, IV_BYTES);
    const decipher = createDecipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(restaurantId));
    decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    try {
      const encrypted = bytes.subarray(IV_BYTES + TAG_BYTES);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    } catch {
      return undefined;
    }
  }
}
