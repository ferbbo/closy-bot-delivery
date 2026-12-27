import type { NestExpressApplication } from '@nestjs/platform-express';

/** The raw body stays next to the parsed one: Meta signs the bytes, not their meaning. */
export const HTTP_OPTIONS = { rawBody: true };

/** Meta sends webhooks of up to 3 MB; the default of Express is 100 kB. */
const BODY_LIMIT = '3mb';

/** A test that needs the same HTTP as the processes creates its app with these two. */
export function configureHttp(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: BODY_LIMIT });
}
