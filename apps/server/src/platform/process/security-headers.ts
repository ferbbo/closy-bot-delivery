import type { NestExpressApplication } from '@nestjs/platform-express';

const ONE_YEAR_SECONDS = 31_536_000;

interface Headers {
  setHeader: (name: string, value: string) => unknown;
}

/**
 * What a browser may do with what the api gives. It has to be called before anything is served.
 * The rules are for the compiled web: in local, Vite serves its own.
 */
export function protectBrowser(
  app: NestExpressApplication,
  {
    filesOrigin,
    isProduction,
  }: {
    /** Where the receipts and voice notes are opened from. */
    filesOrigin: string;
    /** Only there is HTTPS sure. A browser remembers it for a year, also for `localhost`. */
    isProduction: boolean;
  },
): void {
  const policy = contentPolicy(filesOrigin);
  app.use((_request: unknown, response: Headers, next: () => void) => {
    response.setHeader('content-security-policy', policy);
    // For the browsers that do not know `frame-ancestors`.
    response.setHeader('x-frame-options', 'DENY');
    if (isProduction) {
      response.setHeader('strict-transport-security', `max-age=${ONE_YEAR_SECONDS.toString()}`);
    }
    next();
  });
}

function contentPolicy(filesOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    // Radix writes a `<style>` in the page while a dialog is open, with a different text each time
    // (D-170). A style cannot run code.
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    `img-src 'self' ${filesOrigin}`,
    `media-src ${filesOrigin}`,
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
