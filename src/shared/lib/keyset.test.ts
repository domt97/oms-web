import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../../domain/errors';
import { loadAllPages, pagedView } from './keyset';

describe('paged lists', () => {
  const first = { items: ['a'], next: 'c1' };
  it('appends pages of the same first page only', () => {
    const more = { after: first, items: ['b'], next: undefined, loading: false };
    assert.deepEqual(pagedView('m1', { of: 'm1', page: first }, more).items, ['a', 'b']);
    assert.equal(pagedView('m1', { of: 'm1', page: first }, more).next, undefined);
    const reloaded = { items: ['a'], next: 'c1' };
    assert.deepEqual(pagedView('m1', { of: 'm1', page: reloaded }, more).items, ['a']);
  });
  it('shows neither items nor a failure of another merchant', () => {
    const failed = { after: first, items: [], next: 'c1', loading: false, error: new AppError(404, 'x') };
    assert.equal(pagedView('m1', { of: 'm1', page: first }, failed).more?.error?.status, 404);
    const other = pagedView('m2', { of: 'm2', page: { items: ['z'] } }, failed);
    assert.deepEqual([other.items, other.more], [['z'], undefined]);
    assert.deepEqual(pagedView('m2', { of: 'm1', page: first }, undefined), { first: undefined, loaded: false, items: [], next: undefined, more: undefined });
  });
});

describe('all pages', () => {
  it('follows the cursor to the end, or stops and says so', async () => {
    const asked: Array<string | undefined> = [];
    const load = async (after?: string) => {
      asked.push(after);
      const n = Number(after ?? 0);
      return { items: [n], next: n < 2 ? String(n + 1) : undefined };
    };
    assert.deepEqual(await loadAllPages(load), { items: [0, 1, 2], complete: true });
    assert.deepEqual(asked, [undefined, '1', '2']);
    assert.deepEqual(await loadAllPages(load, 2), { items: [0, 1], complete: false });
  });
});
