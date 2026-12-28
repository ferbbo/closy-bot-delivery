import { useSyncExternalStore } from 'react';

export interface Route {
  path: string;
  id: string | null;
}

/** What comes after the `#`, as `links.ts` writes it: `#/conversaciones/{id}`. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [path = '', id = ''] = hash.replace(/^#\/?/, '').split('/');
  return { path, id: id === '' ? null : id };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}
