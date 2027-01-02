import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';

import type { NestExpressApplication } from '@nestjs/platform-express';

const ONE_YEAR_SECONDS = 31_536_000;

/** Serves the compiled web of the panel, next to the routes. False if nobody compiled it. */
export function serveWeb(app: NestExpressApplication, directory: string): boolean {
  if (!existsSync(join(directory, 'index.html'))) {
    return false;
  }
  const assets = join(directory, 'assets') + sep;
  app.useStaticAssets(directory, {
    redirect: false,
    // `/admin` is `admin.html`, the administration of whoever operates the service.
    extensions: ['html'],
    setHeaders: (response: { setHeader: (name: string, value: string) => unknown }, path) => {
      response.setHeader(
        'cache-control',
        // Vite puts the hash of its content in the name of each file of `assets`. The page has
        // none: if it were kept, a tablet would go on with the version before a deployment.
        path.startsWith(assets)
          ? `public, max-age=${ONE_YEAR_SECONDS.toString()}, immutable`
          : 'no-cache',
      );
    },
  });
  return true;
}
