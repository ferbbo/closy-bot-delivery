import { type Literal } from './logging/literal.js';
import { SafeError } from './logging/safe-error.js';

/**
 * For what holds the place of a service until its feature writes it: using it fails (D-45).
 * Nothing falls back to a fake one without saying so.
 */
export function notBuiltYet<const Text extends string>(
  message: Literal<Text>,
): () => Promise<never> {
  return () => Promise.reject(new SafeError(message));
}
