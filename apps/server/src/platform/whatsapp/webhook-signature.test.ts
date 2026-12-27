import { describe, expect, it } from '@jest/globals';

import { signWebhook } from '../../../test/support/meta/webhooks.js';
import { isSignedByMeta } from './webhook-signature.js';

const SECRET = 'app-secret-value';
const BODY = '{"object":"whatsapp_business_account","entry":[],"note":"\\u00f1"}';

const check = (signature: string | undefined, body = BODY) =>
  isSignedByMeta(Buffer.from(body), signature, SECRET);

describe('signature of Meta', () => {
  it('accepts the signature of the exact bytes', () => {
    expect(check(signWebhook(BODY, SECRET))).toBe(true);
  });

  it('refuses the same content written with other bytes', () => {
    expect(check(signWebhook(BODY, SECRET), BODY.replace('\\u00f1', 'ñ'))).toBe(false);
  });

  it('refuses the signature of another secret', () => {
    expect(check(signWebhook(BODY, 'another-secret'))).toBe(false);
  });

  const digest = signWebhook(BODY, SECRET).slice('sha256='.length);

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['without its algorithm', digest],
    ['of another algorithm', `sha1=${digest}`],
    ['cut short', `sha256=${digest.slice(0, -2)}`],
    ['with something after it', `sha256=${digest}zz`],
    ['that is not hexadecimal', 'sha256=notahexvalue'],
  ])('refuses a signature %s', (_case, signature) => {
    expect(check(signature)).toBe(false);
  });
});
