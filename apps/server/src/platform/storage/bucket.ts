import { z } from 'zod';

import type { ExternalResult, TimeLimited } from '../external/external-result.js';
import { SafeError } from '../logging/safe-error.js';

export interface FileToSave extends TimeLimited {
  restaurantId: string;
  /** Our own name, such as the id of the message and its extension. Never one from the customer. */
  name: string;
  content: Uint8Array;
  contentType: string;
}

export interface StoredFile extends TimeLimited {
  key: string;
  content: Uint8Array;
  contentType: string;
}

const FILE_NAME = /^[\w-]+(?:\.\w+)?$/;

/**
 * Receipts and voice notes. Each restaurant has its folder, and that rule lives here so that no
 * provider can forget it: they only receive complete keys that were already checked.
 */
export abstract class Bucket {
  /** Where the links go. The panel lets the browser open files only from there. */
  abstract readonly origin: string;

  /** Saves a file and returns the key to find it later. The same name replaces the file. */
  async save({
    restaurantId,
    name,
    ...file
  }: FileToSave): Promise<ExternalResult<{ key: string }>> {
    if (!FILE_NAME.test(name)) {
      throw new SafeError('Nombre de archivo inválido');
    }
    const key = `${folderOf(restaurantId)}${name}`;
    const result = await this.put({ ...file, key });
    return result.ok ? { ok: true, value: { key } } : result;
  }

  /** A link that expires, or nothing if the file is not of that restaurant. */
  async signedUrl({
    restaurantId,
    key,
    expiresInSeconds,
  }: {
    restaurantId: string;
    key: string;
    expiresInSeconds: number;
  }): Promise<string | undefined> {
    const folder = folderOf(restaurantId);
    if (!key.startsWith(folder) || !FILE_NAME.test(key.slice(folder.length))) {
      return undefined;
    }
    return this.sign(key, expiresInSeconds);
  }

  protected abstract put(file: StoredFile): Promise<ExternalResult<void>>;

  /** Signing is a local calculation: it does not call the provider. */
  protected abstract sign(key: string, expiresInSeconds: number): Promise<string>;
}

function folderOf(restaurantId: string): string {
  if (!z.guid().safeParse(restaurantId).success) {
    throw new SafeError(
      'Falta el restaurante: ningún archivo se guarda ni se enlaza sin uno válido',
    );
  }
  return `restaurantes/${restaurantId}/`;
}
