import { describe, expect, it } from '@jest/globals';

import { AccessTokenVault } from './access-token-vault.js';

const RESTAURANT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER_RESTAURANT = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';
const TOKEN = 'fake-access-token';

describe('AccessTokenVault', () => {
  const vault = new AccessTokenVault('encryption-key');

  it('opens what it sealed, also after a restart', () => {
    const sealed = vault.seal(RESTAURANT, TOKEN);

    expect(vault.open(RESTAURANT, sealed)).toBe(TOKEN);
    expect(new AccessTokenVault('encryption-key').open(RESTAURANT, sealed)).toBe(TOKEN);
  });

  it('does not show the token, and never seals it twice in the same way', () => {
    const sealed = vault.seal(RESTAURANT, TOKEN);

    expect(sealed).not.toContain(TOKEN);
    expect(Buffer.from(sealed.replace('v1:', ''), 'base64').toString('latin1')).not.toContain(
      TOKEN,
    );
    expect(vault.seal(RESTAURANT, TOKEN)).not.toBe(sealed);
  });

  it('does not open the token of another restaurant nor with another key', () => {
    const sealed = vault.seal(RESTAURANT, TOKEN);

    expect(vault.open(OTHER_RESTAURANT, sealed)).toBeUndefined();
    expect(new AccessTokenVault('another-key').open(RESTAURANT, sealed)).toBeUndefined();
  });

  it('does not open something that was changed', () => {
    const sealed = vault.seal(RESTAURANT, TOKEN);
    const bytes = Buffer.from(sealed.replace('v1:', ''), 'base64');

    for (let index = 0; index < bytes.length; index += 1) {
      const changed = Buffer.from(bytes);
      changed.writeUInt8(changed.readUInt8(index) ^ 1, index);
      expect(vault.open(RESTAURANT, `v1:${changed.toString('base64')}`)).toBeUndefined();
    }
  });

  it.each([null, '', 'v1:', 'v1:AAAA', TOKEN, `v2:${'A'.repeat(80)}`])(
    'opens nothing from %p',
    (sealed) => {
      expect(vault.open(RESTAURANT, sealed)).toBeUndefined();
    },
  );
});
