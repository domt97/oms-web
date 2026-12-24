import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newUuid } from './uuid';

describe('newUuid', () => {
  const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const plainHttp = { getRandomValues: crypto.getRandomValues.bind(crypto) };
  it('is a version 4 UUID, also without crypto.randomUUID', () => {
    for (let i = 0; i < 50; i++) assert.match(newUuid(plainHttp), V4);
    assert.match(newUuid(), V4);
    assert.notEqual(newUuid(plainHttp), newUuid(plainHttp));
  });
  it('sets version and variant whatever the random bytes are, and pads', () => {
    const fill = (n: number) => ({ getRandomValues: (<T>(a: T) => (a as Uint8Array).fill(n) as T) as Crypto['getRandomValues'] });
    assert.equal(newUuid(fill(0)), '00000000-0000-4000-8000-000000000000');
    assert.equal(newUuid(fill(255)), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  });
});
