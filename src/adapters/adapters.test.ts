import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Page, Product, ProductSummary } from '../domain/catalog';
import { AppError } from '../domain/errors';
import type { Inventory } from '../domain/inventory';
import type { Store } from '../domain/store';
import type { ProductPort, ShopDirectoryPort, ShopperStockPort, StorePort } from '../ports';
import { createAggregatingCatalog, mapLimited } from './catalog/aggregatingCatalog';
import { createHttpClient, type HttpClient } from './http/client';
import { createShopperStockAdapter } from './http/inventory/inventoryService';
import { toPage, toProduct, toStore, toSummary } from './http/stores/mappers';
import { createProductImportAdapter } from './http/productImport';
import {
  createPresignedUploader,
  UPLOAD_BAD_LINK_MESSAGE,
  UPLOAD_REFUSED_MESSAGE,
  UPLOAD_TIMEOUT_MESSAGE,
  UPLOAD_UNREACHABLE_MESSAGE,
  type PresignedUpload,
  type PresignedUploader,
} from './http/s3/uploader';
import { createCollectionAdapter, createImportUploadClient, createProductAdapter, IMPORT_BUSY_MESSAGE, type ImportUploadClient } from './http/stores/storesService';

// ---------- fixtures shaped like the Java DTOs ----------

const storeJson = {
  id: 's1',
  merchantId: 'm1',
  name: 'Tea House',
  code: 'Q1',
  ownerId: 'o1',
  status: 'ACTIVE',
  address: { city: 'HCMC' },
  config: { autoAcceptOrder: false, allowPreOrder: true, openingTime: null, closingTime: null, timeZone: 'Asia/Ho_Chi_Minh', currency: 'VND', preparationTimeMinutes: 15, maxOrdersPerDay: null },
  businessHours: [{ dayOfWeek: 'MONDAY', openingTime: '08:00:00', closingTime: '22:00:00', closed: false }],
  createdAt: '2026-10-27T05:00:00Z',
  updatedAt: '2026-10-27T05:00:00Z',
} as const;

const pagedJson = {
  content: [
    { id: 'p1', storeId: 's1', name: 'Milk tea', status: 'ACTIVE', skuCount: 2, minPrice: 35000.0, maxPrice: 42000.0, currency: 'VND', createdAt: '2026-10-27T06:00:00Z' },
    { id: 'p2', storeId: 's1', name: 'Draft', status: 'DRAFT', skuCount: 1, minPrice: 1, maxPrice: 1, currency: 'VND', createdAt: '2026-10-27T07:00:00Z' },
  ],
  pageNumber: 0,
  pageSize: 20,
  totalElements: 2,
  totalPages: 1,
  last: true,
};

describe('stores-service mappers (anti-corruption layer)', () => {
  it('normalises LocalTime "HH:mm:ss" to "HH:mm"', () => {
    const s = toStore(storeJson as never);
    assert.equal(s.businessHours[0].openingTime, '08:00');
    assert.equal(s.businessHours[0].closingTime, '22:00');
  });
  it('maps PagedResult to Page and keeps numbers numeric', () => {
    const p = toPage(pagedJson as never, toSummary);
    assert.equal(p.items.length, 2);
    assert.equal(p.total, 2);
    assert.equal(typeof p.items[0].minPrice, 'number');
  });
  it('tolerates missing skus/images arrays', () => {
    const p = toProduct({ id: 'p', storeId: 's', name: 'x', status: 'ACTIVE', createdAt: '', updatedAt: '' } as never);
    assert.deepEqual(p.skus, []);
    assert.deepEqual(p.images, []);
  });
});

describe('http client', () => {
  const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  it('surfaces 4xx messages from ErrorResponse', async () => {
    const http = createHttpClient({ fetchImpl: respond(409, { status: 409, error: 'Merchant code already exists' }) });
    await assert.rejects(http.post('/x', {}), (e: AppError) => e.status === 409 && e.message === 'Merchant code already exists');
  });
  it('hides raw 5xx text', async () => {
    const http = createHttpClient({ fetchImpl: respond(500, { error: 'java.lang.NullPointerException at ...' }) });
    await assert.rejects(http.get('/x'), (e: AppError) => e.status === 500 && !e.message.includes('NullPointer'));
  });
  it('sends an X-Request-Id', async () => {
    let seen: string | null = null;
    const http = createHttpClient({
      fetchImpl: async (_u, init) => {
        seen = new Headers(init?.headers).get('X-Request-Id');
        return new Response('{}', { status: 200 });
      },
    });
    await http.get('/x');
    assert.ok(seen && (seen as string).length >= 8);
  });
  it('turns a network failure into status 0', async () => {
    const http = createHttpClient({ fetchImpl: async () => Promise.reject(new TypeError('fetch failed')) });
    await assert.rejects(http.get('/x'), (e: AppError) => e.status === 0 && e.isUnavailable);
  });
});

describe('product import adapter', () => {
  const importOnce = (fetchImpl: typeof fetch, timeoutMs = 15_000) =>
    createImportUploadClient(createHttpClient({ fetchImpl, timeoutMs })).startImport('m1', 's1', 'file.xlsx');
  const slowOk = (ms: number) => (async (_u: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const t = setTimeout(() => resolve(new Response(JSON.stringify({ status: 'SUCCESS', totalRecords: 3 }), { status: 200 })), ms);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new DOMException('aborted', 'AbortError'));
      });
    })) as typeof fetch;

  it('uses the long import timeout instead of the client default', async () => {
    // client default 20 ms; the import still succeeds after 60 ms
    const r = await importOnce(slowOk(60), 20);
    assert.deepEqual(r, { ok: true, totalRecords: 3, errorMessage: undefined });
    // an ordinary call with the same client times out
    const http = createHttpClient({ fetchImpl: slowOk(60), timeoutMs: 20 });
    await assert.rejects(http.post('/x', {}), (e: AppError) => e.status === 0);
  });

  it('maps 200 FAILED to ok: false with the server message', async () => {
    const r = await importOnce(async () => new Response(JSON.stringify({ status: 'FAILED', errorMessage: 'SKU code(s) already used' }), { status: 200 }));
    assert.deepEqual(r, { ok: false, totalRecords: undefined, errorMessage: 'SKU code(s) already used' });
  });

  it('shows 409 (store already importing) and 400 messages as sent', async () => {
    await assert.rejects(
      importOnce(async () => new Response(JSON.stringify({ status: 409, error: 'An import for this store is already running; wait for it to finish' }), { status: 409 })),
      (e: AppError) => e.status === 409 && e.message.startsWith('An import for this store'),
    );
    await assert.rejects(
      importOnce(async () => new Response(JSON.stringify({ status: 400, error: 'The import file is larger than 5 MB' }), { status: 400 })),
      (e: AppError) => e.status === 400 && e.message === 'The import file is larger than 5 MB',
    );
  });

  it('turns 503 into a "server busy" message (5xx text is otherwise hidden)', async () => {
    await assert.rejects(
      importOnce(async () => new Response(JSON.stringify({ status: 503, error: 'The server is busy with other imports' }), { status: 503 })),
      (e: AppError) => e.status === 503 && e.message === IMPORT_BUSY_MESSAGE,
    );
  });
});

describe('import upload: stores-service calls', () => {
  function recording(status: number, body: unknown) {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
    const client = createImportUploadClient(
      createHttpClient({
        fetchImpl: async (u, init) => {
          calls.push({ url: String(u), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
          return new Response(JSON.stringify(body), { status });
        },
      }),
    );
    return { calls, client };
  }
  const uploadJson = {
    fileName: 'f.xlsx',
    uploadUrl: 'http://localhost:4566/b/m1/s1/imports/f.xlsx?X-Amz-Signature=abc',
    method: 'PUT',
    headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x-amz-tagging': 'purpose=import-upload' },
    expiresAt: '2026-11-15T10:15:00Z',
    maxBytes: 5242880,
  };

  it('requests an upload with the exact size', async () => {
    const { calls, client } = recording(200, uploadJson);
    const r = await client.requestUpload('m1', 's1', 1234);
    assert.deepEqual(calls, [{ url: '/v1/store/merchants/m1/stores/s1/products/import-uploads', method: 'POST', body: { sizeBytes: 1234 } }]);
    assert.deepEqual(r, uploadJson);
  });

  it('shows the 400 and 404 messages of the upload request as sent', async () => {
    await assert.rejects(recording(400, { status: 400, error: 'sizeBytes must be the file size, between 1 and 5242880 bytes' }).client.requestUpload('m1', 's1', 9),
      (e: AppError) => e.status === 400 && e.message.startsWith('sizeBytes must be'));
    await assert.rejects(recording(404, { status: 404, error: 'Store not found' }).client.requestUpload('m1', 's1', 9),
      (e: AppError) => e.status === 404 && e.message === 'Store not found');
  });

  it('starts the import with the file name only (no bucket: the server chooses it, BR-CAT-16)', async () => {
    const { calls, client } = recording(200, { status: 'SUCCESS', totalRecords: 2 });
    await client.startImport('m1', 's1', 'f.xlsx');
    assert.deepEqual(calls, [{ url: '/v1/store/merchants/m1/stores/s1/products/import', method: 'POST', body: { fileName: 'f.xlsx' } }]);
  });
});

describe('presigned uploader (browser → file storage)', () => {
  const upload: PresignedUpload = {
    uploadUrl: 'http://localhost:4566/b/m1/s1/imports/f.xlsx?X-Amz-Signature=secret',
    method: 'PUT',
    headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x-amz-tagging': 'purpose=import-upload' },
  };
  const file = new Blob(['xlsx bytes']);
  const noUrl = (e: AppError) => !e.message.includes('X-Amz') && !e.message.includes('localhost') && e.details.every((d) => !d.includes('X-Amz'));

  it('PUTs the file to the URL with exactly the signed headers (no Accept, no X-Request-Id)', async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    await createPresignedUploader({
      fetchImpl: async (u, init) => {
        seen = { url: String(u), init };
        return new Response('', { status: 200 });
      },
    }).put(upload, file);
    assert.equal(seen?.url, upload.uploadUrl);
    assert.equal(seen?.init?.method, 'PUT');
    assert.equal(seen?.init?.body, file);
    assert.deepEqual(Object.fromEntries(new Headers(seen?.init?.headers).entries()), upload.headers);
  });

  it('maps 403, other statuses, network failures and timeouts to messages without the URL', async () => {
    const status = (n: number) => createPresignedUploader({ fetchImpl: async () => new Response('<Error/>', { status: n }) });
    await assert.rejects(status(403).put(upload, file), (e: AppError) => e.status === 403 && e.message === UPLOAD_REFUSED_MESSAGE && noUrl(e));
    await assert.rejects(status(500).put(upload, file), (e: AppError) => e.status === 500 && e.message === 'File storage rejected the upload (HTTP 500).' && noUrl(e));
    await assert.rejects(
      createPresignedUploader({ fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')) }).put(upload, file),
      (e: AppError) => e.status === 0 && e.message === UPLOAD_UNREACHABLE_MESSAGE && noUrl(e),
    );
    const hanging = (async (_u: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
    const started = Date.now();
    await assert.rejects(createPresignedUploader({ fetchImpl: hanging, timeoutMs: 20 }).put(upload, file),
      (e: AppError) => e.status === 0 && e.message === UPLOAD_TIMEOUT_MESSAGE);
    assert.ok(Date.now() - started < 2_000);
  });

  it('refuses a URL that is not http(s) without calling fetch', async () => {
    let called = false;
    const uploader = createPresignedUploader({
      fetchImpl: async () => {
        called = true;
        return new Response('', { status: 200 });
      },
    });
    await assert.rejects(uploader.put({ ...upload, uploadUrl: 'javascript:alert(1)' }, file),
      (e: AppError) => e.message === UPLOAD_BAD_LINK_MESSAGE && !e.message.includes('javascript'));
    assert.equal(called, false);
  });
});

describe('product import flow (BR-CAT-17)', () => {
  const file = new File(['bytes'], 'products.xlsx');
  const signed = { fileName: 'server-chosen.xlsx', uploadUrl: 'http://s3/u', method: 'PUT', headers: {}, expiresAt: 'x', maxBytes: 5242880 };

  function fakes(opts: { requestFails?: boolean; putFails?: boolean } = {}) {
    const steps: string[] = [];
    const client: ImportUploadClient = {
      requestUpload: async (m, s, size) => {
        steps.push(`request ${m} ${s} ${size}`);
        if (opts.requestFails) throw new AppError(404, 'Store not found');
        return signed;
      },
      startImport: async (m, s, name) => {
        steps.push(`import ${m} ${s} ${name}`);
        return { ok: true, totalRecords: 4 };
      },
    };
    let putBody: Blob | undefined;
    const uploader: PresignedUploader = {
      put: async (u, body) => {
        steps.push(`put ${u.uploadUrl}`);
        putBody = body;
        if (opts.putFails) throw new AppError(403, UPLOAD_REFUSED_MESSAGE);
      },
    };
    return { steps, port: createProductImportAdapter(client, uploader), putBody: () => putBody };
  }

  it('requests an upload of the file size, PUTs the same file, then imports the server-chosen name', async () => {
    const f = fakes();
    const r = await f.port.importFile('m1', 's1', file);
    assert.deepEqual(f.steps, [`request m1 s1 ${file.size}`, 'put http://s3/u', 'import m1 s1 server-chosen.xlsx']);
    assert.equal(f.putBody(), file);
    assert.deepEqual(r, { ok: true, totalRecords: 4 });
  });

  it('never imports after a failed upload, and never uploads after a failed request', async () => {
    const put = fakes({ putFails: true });
    await assert.rejects(put.port.importFile('m1', 's1', file), (e: AppError) => e.status === 403);
    assert.deepEqual(put.steps, [`request m1 s1 ${file.size}`, 'put http://s3/u']);

    const req = fakes({ requestFails: true });
    await assert.rejects(req.port.importFile('m1', 's1', file), (e: AppError) => e.status === 404);
    assert.deepEqual(req.steps, [`request m1 s1 ${file.size}`]);
  });
});

describe('stores-service collection and product adapters', () => {
  function recording() {
    const urls: string[] = [];
    const http = createHttpClient({
      fetchImpl: async (u) => {
        urls.push(String(u));
        return new Response(JSON.stringify(pagedJson), { status: 200 });
      },
    });
    return { urls, http };
  }

  it('lists the products of a collection with paging only', async () => {
    const { urls, http } = recording();
    const page = await createCollectionAdapter(http).products('m1', 's1', 'c1', 2, 20);
    assert.equal(urls[0], '/v1/store/merchants/m1/stores/s1/collections/c1/products?pageNumber=2&pageSize=20');
    assert.equal(page.items[0].name, 'Milk tea');
    assert.equal(page.items[1].status, 'DRAFT');
  });

  it('sends notInCollectionId only when given', async () => {
    const { urls, http } = recording();
    const products = createProductAdapter(http);
    await products.list('m1', 's1', 0, 20, { notInCollectionId: 'c1' });
    await products.list('m1', 's1', 0, 20);
    assert.match(urls[0], /\/products\/search\?.*notInCollectionId=c1/);
    assert.doesNotMatch(urls[1], /notInCollectionId/);
  });
});

describe('shopper stock adapter', () => {
  const http = (fail: number) =>
    ({
      get: async () => {
        throw new AppError(fail, 'x');
      },
    }) as unknown as HttpClient;
  it('reads a 404 for a product as "no inventory record" (BR-CAT-04)', async () => {
    assert.deepEqual(await createShopperStockAdapter(http(404)).byProduct('p'), []);
  });
  it('keeps other errors as errors', async () => {
    await assert.rejects(createShopperStockAdapter(http(503)).byProduct('p'), (e: AppError) => e.status === 503);
  });
});

// ---------- aggregation ----------

function store(id: string, status: Store['status'] = 'ACTIVE'): Store {
  return { ...toStore({ ...storeJson, id } as never), status };
}

function summary(id: string, storeId: string, createdAt: string, status: ProductSummary['status'] = 'ACTIVE'): ProductSummary {
  return { id, storeId, name: `Product ${id}`, status, skuCount: 1, minPrice: 1000, maxPrice: 1000, currency: 'VND', createdAt };
}

function fakes(opts: { shops: string[]; failingStore?: string; failingList?: string; closed?: string[]; inventory?: () => Promise<Inventory[]> }) {
  const calls = { list: 0, get: 0, inFlight: 0, maxInFlight: 0 };
  const directory: ShopDirectoryPort = { list: async () => opts.shops.map((id) => ({ merchantId: 'm1', storeId: id, name: id })) };
  const stores = {
    get: async (_m: string, id: string) => {
      calls.get++;
      if (id === opts.failingStore) throw new AppError(503, 'down');
      return store(id, opts.closed?.includes(id) ? 'CLOSED' : 'ACTIVE');
    },
  } as unknown as StorePort;
  const products = {
    list: async (_m: string, id: string): Promise<Page<ProductSummary>> => {
      calls.list++;
      calls.inFlight++;
      calls.maxInFlight = Math.max(calls.maxInFlight, calls.inFlight);
      await new Promise((r) => setTimeout(r, 5));
      calls.inFlight--;
      if (id === opts.failingList) throw new AppError(500, 'boom');
      return { items: [summary(`${id}-a`, id, '2026-10-27T01:00:00Z'), summary(`${id}-d`, id, '2026-10-27T09:00:00Z', 'DRAFT')], page: 0, size: 20, total: 2, totalPages: 1 };
    },
    get: async (): Promise<Product> => {
      throw new AppError(404, 'gone');
    },
  } as unknown as ProductPort;
  const stock: ShopperStockPort = {
    byProduct:
      opts.inventory ??
      (async (): Promise<Inventory[]> => [{ id: 'i', productId: 'p', sku: 'K', merchantId: 'm1', storeId: 's', quantity: 9, reservedQuantity: 7, availableQuantity: 2, status: 'ACTIVE', updatedAt: '' }]),
  };
  return { calls, catalog: createAggregatingCatalog({ directory, stores, products, stock }, { maxShops: 3, concurrency: 2 }) };
}

describe('aggregating catalog (temporary storefront read model)', () => {
  it('caps the number of shops and the concurrency', async () => {
    const { calls, catalog } = fakes({ shops: ['a', 'b', 'c', 'd', 'e'] });
    const r = await catalog.search('');
    assert.equal(r.shopsSearched, 3);
    assert.equal(calls.list, 3);
    assert.ok(calls.maxInFlight <= 2);
  });
  it('shows only ACTIVE products of ACTIVE stores', async () => {
    const { catalog } = fakes({ shops: ['a', 'b'], closed: ['b'] });
    const r = await catalog.search('');
    assert.deepEqual(r.items.map((p) => p.id), ['a-a']);
  });
  it('returns partial results when a shop fails', async () => {
    const { catalog } = fakes({ shops: ['a', 'b', 'c'], failingStore: 'b', failingList: 'c' });
    const r = await catalog.search('');
    assert.deepEqual(r.items.map((p) => p.id), ['a-a']);
    assert.equal(r.shopsFailed, 2);
  });
  it('deduplicates shops listed twice', async () => {
    const { calls, catalog } = fakes({ shops: ['a', 'a'] });
    await catalog.search('');
    assert.equal(calls.list, 1);
  });
  it('exposes only available stock, never on-hand/reserved', async () => {
    const { catalog } = fakes({ shops: [] });
    assert.deepEqual(await catalog.stock('p'), { K: 2 });
  });
  it('flags a deleted product in the cart as unavailable', async () => {
    const { catalog } = fakes({ shops: [] });
    const { checks, failedCalls } = await catalog.checkCart([
      { merchantId: 'm1', storeId: 'a', storeName: 'a', productId: 'p', productName: 'x', skuId: 'k', sku: 'K', price: 1, currency: 'VND', quantity: 1 },
    ]);
    assert.equal(checks.k.onSale, false);
    assert.equal(checks.k.available, 2);
    assert.equal(failedCalls, 0, 'a 404 is a fact, not a failure');
  });
  it('marks a cart SKU without an inventory record as not orderable (BR-CAT-04)', async () => {
    const { catalog } = fakes({ shops: [] });
    const { checks } = await catalog.checkCart([
      { merchantId: 'm1', storeId: 'a', storeName: 'a', productId: 'p', productName: 'x', skuId: 'z', sku: 'NO-RECORD', price: 1, currency: 'VND', quantity: 1 },
    ]);
    assert.equal(checks.z.available, null);
  });
  it('marks every SKU of a product with no inventory record as not orderable (BR-CAT-04)', async () => {
    const { catalog } = fakes({ shops: [], inventory: async () => [] });
    assert.deepEqual(await catalog.stock('p'), {});
    const { checks, failedCalls } = await catalog.checkCart([
      { merchantId: 'm1', storeId: 'a', storeName: 'a', productId: 'p', productName: 'x', skuId: 'k', sku: 'K', price: 1, currency: 'VND', quantity: 1 },
    ]);
    assert.equal(checks.k.available, null);
    assert.equal(failedCalls, 0);
  });
  it('keeps stock unknown (undefined, counted as a failed call) when inventory cannot be read', async () => {
    const { catalog } = fakes({ shops: [], inventory: async () => { throw new AppError(503, 'down'); } });
    await assert.rejects(catalog.stock('p'));
    const { checks, failedCalls } = await catalog.checkCart([
      { merchantId: 'm1', storeId: 'a', storeName: 'a', productId: 'p', productName: 'x', skuId: 'k', sku: 'K', price: 1, currency: 'VND', quantity: 1 },
    ]);
    assert.equal(checks.k.available, undefined);
    assert.equal(failedCalls, 1);
  });
  it('counts failed calls in a cart check', async () => {
    const { catalog } = fakes({ shops: [], failingStore: 'a' });
    const { failedCalls } = await catalog.checkCart([
      { merchantId: 'm1', storeId: 'a', storeName: 'a', productId: 'p', productName: 'x', skuId: 'k', sku: 'K', price: 1, currency: 'VND', quantity: 1 },
    ]);
    assert.equal(failedCalls, 1);
  });
  it('caches stores per (merchant, store): another merchant id is not served from cache', async () => {
    const { calls, catalog } = fakes({ shops: [] });
    await catalog.getShop('m1', 'a');
    await catalog.getShop('m1', 'a');
    await catalog.getShop('m2', 'a');
    assert.equal(calls.get, 2);
  });
});

describe('mapLimited', () => {
  it('never rejects and keeps order', async () => {
    const r = await mapLimited([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error('x');
      return n * 10;
    });
    assert.deepEqual(r.map((x) => x.status), ['fulfilled', 'rejected', 'fulfilled']);
  });
});
