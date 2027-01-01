import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readConfig } from './config';

describe('the switches', () => {
  it('the real checkout is off unless it is turned on', () => {
    for (const v of [undefined, '', 'false', 'yes', false]) assert.equal(readConfig({ VITE_REAL_CHECKOUT: v, DEV: true }).realCheckout, false, String(v));
    assert.equal(readConfig({ VITE_REAL_CHECKOUT: 'true' }).realCheckout, true);
  });
});
