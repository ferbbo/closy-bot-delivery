import type { ReactNode } from 'react';

import { Alert } from './ui/alert.js';
import { Button } from './ui/button.js';

/** Something that somebody has to know, until they say that they do. */
export function Notice({ children, onKnown }: { children: ReactNode; onKnown: () => void }) {
  return (
    <Alert
      variant="destructive"
      className="flex flex-wrap items-center justify-between font-semibold"
    >
      <p>{children}</p>
      <Button type="button" variant="outline" onClick={onKnown}>
        Entendido
      </Button>
    </Alert>
  );
}
