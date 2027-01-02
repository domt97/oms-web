# oms-web — Architecture

Status: **proposed** (2026-10-27) — accepted when the owner merges the first PR. Reviewed by `plan-reviewer`
(oms-workspace agent); its findings are applied below. Related: `oms-workspace` (system map, business rules, integration).

## 1. Context

oms-web is the browser front end of a multi-merchant marketplace for one market (Vietnam, VND).
Two audiences, two entry points, one codebase:

| App | Base path | Audience | Shape |
|-----|-----------|----------|-------|
| **Storefront** | `/` | Shoppers. Browsing is open; an account is required to build a cart and order (**BR-USR-02**) | Marketplace: products with search and filters, shops, product, cart grouped by shop, checkout split per store (**BR-ORD-01**), my orders |
| **Seller Centre** | `/seller` | Merchant staff | Back office with its own layout: merchant, stores, products & stock, collections, settings, closures |

Shoppers never see seller UI; the Seller Centre is linked from the storefront's header (wide screens) and footer.
Both apps ship in one bundle for now. They share only `domain`, `ports`, `adapters` and `shared`, so they can
become two deployables later (§9).

### Backend reality (2026-10)

| Need | Backend today | Front end today |
|------|---------------|-----------------|
| Seller operations | stores-service `/v1/store/merchants/{merchantId}/…`, inventory-service `/v1/inventory/merchants/{merchantId}/stores/{storeId}/…` | HTTP adapters |
| Product import file | stores-service signs a presigned PUT into the store's import folder (BR-CAT-17) | the browser PUTs the file **straight to file storage** (S3; LocalStack locally), the one call that leaves the API origin |
| Public catalog across merchants — shop list, feed, search (**BR-USR-05**, 🟢 later phase) | **Missing**; only per-store listing under a merchant path, no keyword/status filter | `AggregatingCatalogAdapter` with hard limits (§4.1) |
| Shop list for shoppers | **Missing** | `ShopDirectory`: featured-shops file + demo mode (§4.2) |
| Categories | **Missing** (`categoryId` exists, no API) | Four static word lists looked up in product names (§4.1) |
| Shopper identity | The same account and session as staff (BR-USR-14), oms-gateway `/auth/**`; the profile (name, phone) in customer-service `/v1/customer/me` (ADR 0010 in oms-workspace) | Sign-up, sign-in, account page (§6.5) |
| Cart | cart-service `/v1/cart/me` (ADR 0011 in oms-workspace) | HTTP adapter (§6.6) |
| Shopper's orders | order-service `/v1/order/me/orders` | HTTP adapter with `VITE_REAL_CHECKOUT` (§6.7), else the demo orders of this browser, clearly labelled |
| Shopper's checkout, delivery fee | cart-service `/v1/cart/me/checkout`, order-service `/v1/order/me/delivery-quotes`; both switched off until the go-live gates | HTTP adapter with `VITE_REAL_CHECKOUT` (§6.8), else a local mock, clearly labelled |
| Staff identity, merchant membership | oms-gateway `/auth/**` (ADR 0009 in oms-workspace), stores-service memberships | Sign-in, sign-up, change password; the member's merchants and stores (§6.1) |

## 2. Layers and the dependency rule

```
src/
  domain/      pure TypeScript: models + rules. No React, no fetch, no storage.
  ports/       interfaces the UI needs (CatalogPort, CartPort, OrderPort, ProfilePort, AuthPort, seller ports, Services)
  adapters/    port implementations: http/ (auth/ = the gateway's session endpoints, customer/, cart/, stores-service, inventory-service + DTOs + mappers, s3/ presigned upload), catalog/, local/, static/
  shared/      lib/ (router, async hooks, services context, formatting), ui/ (kit, icons, styles) and account/ (sign-in, sign-up and password forms of both apps). No business rules.
  features/
    storefront/  StorefrontApp (layout + routes) and pages: products, shop, product, cart, checkout, orders, account
    seller/      SellerApp (sign-in guard, layout + routes) and pages: account, merchants, members, stores, orders, products, collections
  app/         composition root: config.ts, services.ts (adapters → ports), main.tsx (picks the app by path)
```

Allowed imports — enforced by `npm run lint:arch` (`scripts/check-architecture.mjs`, also run as a test). The checker reads
static imports, `import type`, `export … from` and dynamic `import()`.

| From \ To | domain | ports | adapters | shared | features/storefront | features/seller | app | packages |
|-----------|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|-----|
| domain    | ✓ | – | – | – | – | – | – | none |
| ports     | ✓ | ✓ | – | – | – | – | – | none |
| adapters  | ✓ | ✓ | ✓ | – | – | – | – | none |
| shared    | ✓ | ✓ | – | ✓ | – | – | – | react, react-dom |
| features/storefront | ✓ | ✓ | – | ✓ | ✓ | – | – | react |
| features/seller | ✓ | ✓ | – | ✓ | – | ✓ | – | react |
| app       | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | react, react-dom |

- **Features never import adapters or `app/`.** They get ports through `useServices()` (`shared/lib/services.tsx`);
  only `app/services.ts` builds the adapters. Tests can provide fake `Services` the same way.
- **The two apps never import each other.** Shared pieces go to `shared/` (UI) or `domain/` (rules).
- **Backend DTOs stop at the adapter** (anti-corruption layer): `adapters/http/stores/dto.ts` mirrors the Java DTOs;
  `mappers.ts` turns them into domain models (e.g. `LocalTime "08:00:00"` → `"08:00"`, `PagedResult` → `Page`).
- Tests (`*.test.ts`) may also use `node:*` modules and import `scripts/`.

## 3. Domain rules

Only decided rules (✅ / 🟢) or rules the owner confirmed on 2026-10-27; display logic is marked as such.

| Rule | Module | Source |
|------|--------|--------|
| Money is shown in the currency the server names, VND when there is none; whole đồng | `domain/money.ts` | BR-MER-01, BR-STO-03 |
| Merchant code: 1–50 ASCII letters/digits, case-insensitive | `domain/merchant.ts` | BR-MER-04 |
| Account required to build a cart and order; one cart per customer, on the server | sign-in guard on add-to-cart; cart-service | BR-USR-02, BR-CRT-01, BR-CRT-05 |
| Name and phone of the customer; what a failed save means | `domain/customer.ts` (§6.5) | BR-USR-15, BR-MER-01 |
| Username (a new one has a letter) and password hints | `domain/account.ts` | BR-USR-08, BR-USR-09 |
| Quantity per line 1–99; one press of "Add" counts once, also after a lost answer (`nextAdd`, `afterFailedAdd`) | `domain/cart.ts` | BR-CRT-02 |
| Checkout = one order per store, one `checkoutId`, with the subtotals of the cart that is shown | `domain/order.ts` `splitIntoOrders` | BR-ORD-01 |
| Only ACTIVE stores take orders and appear in feeds; non-ACTIVE shop pages say "not taking orders" | `domain/store.ts` `takesOrders` | BR-STO-02 order rule — **decided 2026-10-27** |
| Only ACTIVE products are shown to shoppers | `domain/catalog.ts` `isOnSale` | BR-CAT-01 — **decided 2026-10-27** |
| Shoppers see stock as a status: In stock / Only N left (N ≤ 5) / Sold out / Not available. A SKU with no inventory record, or an INACTIVE one, is **Not available**; stock that could not be read is unknown and does not block. Neither messages nor quantity caps reveal a count above 5 | `domain/inventory.ts` `stockBySku`, `availableFor`, `stockLevel`, `domain/cart.ts` | BR-CAT-04 (🟢 2026-10-27, no record = not orderable 2026-11-05); BR-CAT-03, BR-INV-08 |
| Problems in the cart are **flagged, never removed**. The server finds them and decides what blocks the checkout (`blocked`); the page only has the texts, and a general one for a flag it does not know. What could not be checked is said once and blocks nothing | `domain/cart.ts` `storeIssues`, `lineIssues`, `hasUnknownFacts` | BR-CRT-03 |
| "Open now" = inside today's hours in the store time zone, opening and closing minute inclusive (as `BusinessHour.isOpen`) | `domain/store.ts` `isOpenNow` | BR-STO-04 ✅ hours part; closures (🟡) are ignored — hint only |
| A manual stock change counts once: one idempotency key per change; a new one only after a 200 or a 409 `IDEMPOTENCY_KEY_REUSED`; an unanswered change can only be sent again as it is (§6.4) | `domain/stockAdjustment.ts` | BR-INV-12 |
| Shopper filters: a price range matches when it overlaps the chosen one; a product without a price shows only while no price is chosen; prices in several currencies are never compared (no price filter and no sort by price then) | `domain/productFilter.ts` | display logic; BR-MER-01 |
| Stock on hand after each change is counted back from the current number; order holds do not change it; no trend when it does not add up | `domain/inventory.ts` `stockTrend` | display logic; BR-INV-05 |
| Merchant-entered image URLs: only http(s) | `domain/catalog.ts` `safeImageUrl` (display); `domain/productForm.ts` `isAbsoluteHttpUrl` (forms) | security |
| Product edit: SKU code is the identity and read-only once created; removing an option is a soft remove (the code stays reserved; typing the code again later brings back the same option with the values then entered — within one edit it is simply kept); status never goes back to DRAFT; an on-sale product needs an option on sale; limits 100 options / 20 images / 5000-character description; prices ≥ 0 with ≤ 2 decimals, whole VND | `domain/productForm.ts` (`nextProductStatuses`, `productFormProblems`) — hints only, the backend decides | BR-CAT-08..11, BR-MER-01 |
| Store orders: time left to accept is counted from the server's clock, never the browser's time of day; staff reject with one of four codes, `ACCEPT_TIMEOUT` is only shown; after a 409 or a lost answer the order itself says what became of it | `domain/storeOrder.ts` | BR-ORD-08, BR-ORD-17 |
| What each role is offered; who may handle which member; stores a role may give (≤ 100, a MANAGER at least one); what an accept without a clear answer means | `domain/membership.ts` `can`, `domain/members.ts` | BR-USR-06, BR-MER-07, BR-MER-10 |
| Update-product is a **full replace**: fields the form does not edit (thumbnail, category, SKU dimensions) are sent back as loaded, and untouched fields keep their stored value exactly, so an untouched form changes nothing | `domain/productForm.ts` `toUpdateInput` (round-trip tested) | stores-service#48 |
| Every price is in the store's currency: product forms open only once the store is read; an option with a price in another currency has to be priced again before the product can be saved | `domain/store.ts` `storeCurrency`, `domain/productForm.ts` `toEditForm` | BR-STO-09 |
| Store code: small letters are shown and sent as capitals; A–Z, 0–9 and "_", at most 20 | `domain/store.ts` `storeCodeProblem` | BR-STO-01 |

The front end never decides real availability, prices or totals: order-service will (BR-CRT-04, BR-ORD-14, BR-PRC-03).

## 4. Ports and temporary adapters

| Port | Adapter now | Adapter later |
|------|-------------|---------------|
| `CatalogPort` | `AggregatingCatalogAdapter` | HTTP adapter for the public catalog/search read model (BR-USR-05) |
| `ShopDirectoryPort` (inside the catalog) | config file + demo workspace | removed (catalog lists shops) |
| `ShopperStockPort` (inside the catalog) | HTTP, the anonymous inventory read by product | removed (the public read model carries a stock status) |
| `CategoryPort` | static word lists | category API |
| `CartPort` (the cart; observed: how much is in it) | HTTP, cart-service `/v1/cart/me` | same |
| `CustomerOrderPort` (the customer's own orders: list, one, cancel) | HTTP, order-service `/v1/order/me/orders` | same |
| `CheckoutPort` (delivery fees, start a checkout, the newest one) | HTTP, cart-service and order-service | same |
| `OrderPort` (demo; not created with `VITE_REAL_CHECKOUT`) | local mock, split per store; empties the cart on the server first | removed with the demo |
| `ProfilePort` (the customer's own name and phone) | HTTP, customer-service `/v1/customer/me` | same |
| `AuthPort` (the session of shoppers and staff) | HTTP, oms-gateway `/auth/**` | same |
| `MembershipPort` (my merchants, my stores of a merchant) | HTTP | same |
| `MemberPort`, `InvitationPort` (members of a merchant; invite, revoke, accept) | HTTP | same |
| `StoreOrderPort` (a store's orders: list, accept, reject) | HTTP, order-service | same |
| `MerchantPort`, `StorePort`, `ProductPort`, `CollectionPort`, `InventoryPort` | HTTP | same |
| `ProductImportPort` | stores-service upload request → presigned PUT to file storage → import (`adapters/http/productImport.ts`) | same |
| `SellerWorkspacePort` | local (closures; in demo mode also the stores opened here) | list API for closures |

### 4.1 Aggregating catalog — limits (`adapters/catalog/aggregatingCatalog.ts`)

The backend "search" only filters by store (no keyword, no status) and has no page-size cap; it orders by `createdAt`
(or `updatedAt`, `name`, `id`) with `id` as the last key, and rejects other sort fields with 400 (stores-service, 2026-10).
Stock is one call per product. So the adapter:

- reads at most **12 shops**, with at most **4 requests in flight** per operation (one shared pool), **20 products** per page (hard cap 50),
  **1 page per shop** for the list and search, sorted by `createdAt` only;
- filters ACTIVE stores and ACTIVE products on the client — shop pages can therefore be short;
- search and all filters run on the loaded set only; the page says "from the newest products of N shops";
- categories are **temporary word lists** (`adapters/static/categories.ts`, decision 2026-12-24): whole words of the product's name, without case and
  accents; a button is offered only when it finds a loaded product. They go when a category API exists;
- never fails a page because one shop fails: results carry `shopsSearched` / `shopsFailed` and the UI shows a
  "results may be incomplete" notice;
- never calls inventory-service on list pages; stock is read on the product page only (the cart brings its own);
- reads a **404** of `GET /v1/inventory/inventories/products/{productId}` as "no inventory record" (inventory-service answers 404 when a product has none; BR-CAT-04 → Not available). Any other 404 (wrong proxy route, renamed path) would therefore show every product as Not available without an error: if that endpoint changes, change the adapter (`createShopperStockAdapter` in `adapters/http/inventory/inventoryService.ts`) with it. The Seller Centre does not use it: on the store-scoped paths "no record" is an empty list and a 404 means no access to the store;
- maps only `availableQuantity` from inventory (on-hand and reserved counts never reach the UI — but the HTTP response still carries them, visible in DevTools; this ends with the public read model, open question 34);
- caches store details for 60 s;
- every HTTP call has a timeout (15 s, body included; a call may override it, e.g. product import uses 60 s because stores-service runs it in the request and may wait for a free import slot; the presigned file upload has 120 s); the featured-shops file has its own 8 s timeout and a failed load is retried, not cached;

### 4.2 Shop directory (decision 2026-10-27)

Featured shops come from `public/storefront-shops.json` (served with the app, editable without a rebuild).
In **demo mode** (`VITE_STOREFRONT_DEMO`, default on in `npm run dev`, off in builds) the directory also lists
stores created in the Seller Centre in the same browser. The storefront never reads seller storage itself; only the
directory adapter does, and only in demo mode. Turn demo mode off for any shared deployment.

### 4.3 Seller endpoints used by the storefront (temporary, must be removed)

Until the public catalog exists, the storefront calls merchant-scoped stores-service endpoints and the unscoped
inventory read (open question 6). The gateway lets exactly these four reads through without a session (store detail,
product search, product detail, inventory by product); of the storefront's other calls only `/auth/**` works without one.
The anonymous reads do not keep a session alive (§6.5). Consequences:

- **These four reads must stay anonymous until the public catalog API (BR-USR-05) ships**, also when stores-service
  enforces staff tokens, otherwise the storefront breaks (recorded as oms-workspace open question 34; oms-web is listed as a consumer in `integration.md`).
- Storefront URLs contain `merchantId` (`/shop/:merchantId/:storeId`); they will change when the public API
  introduces shop slugs. Accepted.

## 5. Routing

- `/` and `/search` are the same page (`features/storefront/products/`): its filters are the query string, `q`, `category`, `min`, `max`, `shop`
  (repeated) and `sort`, so Back, a reload and a shared link keep them. An unknown or invalid value is ignored
  (`domain/productFilter.ts`). While a price slider moves only the list follows; the URL gets one step once it rests, and Back or a new search
  before that drops it.
- Path-based routes. Storefront: `/`, `/search`, `/shop/:merchantId/:storeId`,
  `/product/:merchantId/:storeId/:productId`, `/cart`, `/checkout`, `/orders`, `/orders/:orderId` (only with `VITE_REAL_CHECKOUT`), `/login?next=`, `/sign-up?next=`, `/account`
  (`?welcome=1&next=` right after signing in without a profile).
  Seller Centre: `/seller/sign-in`, `/seller/sign-up`, `/seller/change-password`, `/seller/merchants`, `/seller/accept-invitation`, `/seller/m/:merchantId`, `/seller/m/:merchantId/stores/new`, `/seller/m/:merchantId/members`,
  `/seller/m/:merchantId/s/:storeId[/orders|/products|/products/new|/products/:id|/products/:id/edit|/collections|/collections/:id|/settings|/closures]`.
- `/seller` and `/seller/**` (exact segment match) → Seller Centre; everything else → storefront.
- Signed out, the Seller Centre shows the sign-in form at whatever `/seller` URL was opened: there is no return address
  in a URL to check. After a sign-out, or when someone else signs in, the old page's URL is left.
- **Reserved prefixes** never used by app routes: `/v1/`, `/auth/`, `/internal/`, `/assets/`.
- Dev proxy (`vite.config.ts`): `/v1/` and `/auth/` → oms-gateway :8078 (trailing slashes on purpose).
  `/internal/*` is never proxied. The port is fixed (`strictPort`): the gateway accepts writes from its configured origin only.
- Production: one origin for the app and the API. The reverse proxy routes `/v1/` and `/auth/` to oms-gateway and serves
  `index.html` for unknown paths **except** these two (an unknown API path must return the gateway's 404, not HTML with 200).
  Once the apps are split, the storefront host should not route seller write endpoints.
- `next` (`/login`, `/sign-up`, `/account`) only accepts same-app paths (no `//host`, no `/seller`, no reserved prefixes).

## 6. State, loading and errors

| Kind | Where |
|------|-------|
| Server data | per page with `useAsync` (stale responses ignored); what changes while it is open with `usePolling` (§6.2) or `useWatch` (§6.7) |
| Session, number of items in the cart, demo orders, seller workspace | adapter-owned observables, read with `useObservable` (`useSyncExternalStore`) |
| Open stock changes | an observable of the signed-in Seller Centre (§6.4) |
| Forms | local state; writes through `useAction` (pending state, ignores double submit), a stock change through its own state (§6.4) |

Seller-side safety: business hours are validated before saving (open days need both times, opening < closing — the
backend does not validate and would fail later); closure times are entered in the browser's time zone and labelled so;
a stock change without an answer is sent again with the same key (§6.4); the Excel
import checks the file (.xlsx, at most 5 MB, `domain/productImport.ts`) before anything is sent, uploads it with the
presigned URL and imports only after the upload succeeded (BR-CAT-17); it is offered to every seller.

Every page renders four states: **loading** (skeleton or spinner), **empty** (with a next step), **error**
(`ErrorBox`), **partial** (catalog fan-out). Stock "unknown" shows nothing and does not block.

Product edit (`features/seller/products/ProductEditPage.tsx`): the form sends the `version` it loaded. A 409 is either a stale
version or a SKU code used by another product of the store; the page re-reads the product and compares versions
(`classifyConflict`) instead of parsing the message — stale → "Reload latest" (the form is keyed by version, so it resets),
same version → a SKU code clash: the edits are kept and the user is asked to check the new codes; if the re-read fails, only the server message is shown. Edit is hidden when the backend sends no `version`.

Number fields in forms (prices, weights): take **plain decimals** (no exponent, sign or thousands separator) and check
them in the domain (`productFormProblems`), matching the backend's precision — price ≥ 0 with ≤ 2 decimals and whole
VND, dimensions ≤ 2 decimals. The `step` of an `<input type="number">` must match that precision (1 for VND, 0.01
otherwise): the browser's own step check blocks submission, and a too-coarse step (e.g. 1000) silently rejects valid
stored values. Show the formatted amount next to a price so `30.000` visibly reads as 30 đồng.

### 6.1 Session

One session for the storefront and the Seller Centre; what only the storefront does is in §6.5. It is an httpOnly cookie of oms-gateway; the page knows only `{userId, displayName}`, in memory. The browser
contract is oms-workspace `architecture/integration.md` → *REST — oms-gateway*. Decisions are pure functions in
`domain/auth.ts`; the adapter is `adapters/http/auth/authService.ts`; the guards are `SellerApp` and the
storefront's `RequireSignIn` (convenience only: the server authorises).

- **CSRF:** every non-GET sends `X-XSRF-TOKEN`, read from the cookie right before the call (`GET /auth/csrf` first when
  there is none). `CSRF_INVALID` → a new token and one repeat. The token changes when
  someone signs in or out, so on a `/v1` call `/auth/me` must first confirm that the user who started the write is still the one
  signed in. The presigned upload never gets the header.
- **401 `UNAUTHENTICATED` on a `/v1` call** was never executed. `/auth/me` decides: same user → the call is repeated once;
  someone else → not repeated, their own pages are mounted; nobody → the session expired. `/auth/**` calls are never repeated.
- **Expired session:** the sign-in form replaces the page on screen, the page stays mounted but hidden and inert. The
  same user goes on where they were (a half-filled form survives, failed loads run again); another user starts fresh. An explicit
  sign-out unmounts everything. Code with timers must stop while nobody is signed in.
- **Outage (503, timeout):** never a sign-out. Before the first answer the page offers "try again"; later nothing changes.
- **Password change:** 30 s of its own (the gateway may need about 22 s). Without a clear answer it counts as "maybe changed":
  signed out, and the form says to try the new password, then the old one. When another tab signed in or out meanwhile, that newer
  session is left alone. A sign-out during a change wins over the session the change brings.
- **Tabs** share the cookie and tell each other over `BroadcastChannel` `oms-auth` (signed in, signed out, change started,
  change ended; no user data). While a change runs no tab asks `/auth/me`: the browser may still hold the old cookie. On focus
  a Seller Centre tab asks again, a storefront tab as in §6.5.
- **Writes without an answer:** `AppError.outcomeUnknown` and the text "it may have been saved". `AUTH_UNAVAILABLE`,
  `MEMBER_BUSY`, `ORDER_BUSY`, `STORE_UNAVAILABLE` and stores-service's import 503 (no code) mean nothing was written; `STOCK_BUSY` and
  `CART_BUSY` do not promise that. A call with an idempotency key says "send it again" instead of "check first".

### 6.2 Store orders

`features/seller/orders/StoreOrdersPage.tsx`; the endpoints are in oms-workspace `architecture/integration.md` → *REST — order-service*.

- **Waiting orders are loaded every 15 s** (`usePolling`, `shared/lib/poller.ts`), whichever tab of the page is open, also in a
  hidden browser tab, and at once when the tab is shown or after a decision. The number waiting is in the browser tab's title. A hidden
  tab is best effort: browsers slow its timers down (often to one a minute), may freeze or discard it, and a sleeping computer
  runs nothing; then nobody is told, and an unanswered order is rejected after 5 minutes.
- **An open orders page keeps the session alive** (up to the realm's 10 h instead of 30 idle minutes; decided by the owner 2026-12-23): on
  a shared computer staff sign out. Polling and the countdown stop while nobody is signed in.
- A failed round keeps the list and says it may be old. A 404 empties it: no access, or access that has not reached order-service yet;
  it is asked once a minute then, because the server counts every refusal.
- One page of 50: the list is sorted by deadline, so the rest are less urgent and move up as orders are answered (if
  order-service's deadline job stands still, overdue orders fill it).
- The customer's **note** of an item is shown under it, on every tab, as plain text. It may hold personal data: never log or store it.
- **Accept and reject** are never repeated by themselves, except as in §6.1; pressing again is safe. After a 409 or without an
  answer the page reads the order and says what it is now. A failure is kept by the page, on every tab, until it is hidden; when its
  order leaves the waiting list the page reads the order until it knows how it ended. "Accept" stays available at 0:00: the server decides.
- **The status** comes from one table (`statusBadge`): only `REJECTED` is shown as rejected, and a status this build does not know as its raw code. An order that has
  moved on after "accepted" (`PREPARING` and later) still counts as accepted when the page finds out what became of a decision; a cancelled one is reported as cancelled.
- After an out-of-stock reject the page links to the stock page (STAFF: ask a manager, BR-USR-06): the reject puts the goods back in stock (BR-ORD-09).
- The page does not load the store itself, so orders stay workable while stores-service is down.

### 6.3 Roles, members and invitations

- **Roles** (`features/seller/access.tsx`): `useMay()` hides a button or link, `<Only action>` guards a page; the table is
  `domain/membership.ts`. For display only: the services decide. They check the
  role for members, invitations, orders, stock, stores and catalog. Until the role is loaded nothing is offered; when the memberships cannot be loaded everything is, so that
  an outage does not stop an owner. The role is read when the Seller Centre opens: a new one shows after a page reload.
- **The invitation code is a secret**: shown once (the next one can be made after it is hidden), held in the page's memory, pasted into a form by the invited person; never in a
  URL, storage or the console, so there is no invitation link.
- **Accept:** `INVITATION_USED` or a lost answer may mean that this user has just joined, so the merchants are compared with those
  read just before the code was first sent.
- **Lost answers elsewhere:** an edit, a remove and a revoke can be repeated; after an unclear remove the list decides. An invitation created
  without an answer has a code nobody saw: revoke it and invite again.
- **Lists** arrive in random order, so all pages are read (up to 500 entries, then the page says that there are more) and sorted here.
- **Editing** replaces all stores: chosen stores that are not loaded are kept. 409 `MEMBER_CHANGED` → the latest version in a fresh form; after an
  unclear save the page says that the change may be the user's own.
- People are shown by user id: the backend has no names. Everybody finds their own on the account page.

### 6.4 Stock changes

`features/seller/products/ProductDetailPage.tsx` (form: `AdjustForm.tsx`; numbers, chart and history: `StockOverview.tsx`); the rule is `domain/stockAdjustment.ts`, the open changes are in
`features/seller/products/stockChanges.ts`, created by `SellerDataProvider`.

- **One state per inventory**, above the pages: one call at a time, whichever form started it. The answer settles the change even
  when its page is gone, and any page that shows the inventory gets it.
- **No clear answer** (network, 5xx, `STOCK_BUSY`): the form is locked and only offers **Send again**: the same change with the same key.
  Another change would need a new key, and then both might count.
- **Refused:** the form opens and the key is kept, also when the seller edits the change. When a *repeat* is refused, only
  `INSUFFICIENT_STOCK` or a 400 shows that the first try was not saved; a 401, 403, 404, 429 or `AUTH_UNAVAILABLE` comes before the
  service looks at the key, so the change stays unanswered.
- Only a 200 with the inventory itself counts as saved. While a change is sent the form shows it and cannot be edited; what was not saved
  comes back into the form, and the option says "Change not confirmed" or "Change not saved".
- **The key is only in memory**, never in storage or a URL: a page load, a sign-out or a password change that ends the session forgets it. While a change is
  open the browser is asked to confirm a reload or a close (best effort), and Sign out, Sign out everywhere and Change password ask in
  this tab. Not covered (accepted by the owner 2026-12-24): the same in another tab, and a page closed without asking. The
  seller then checks the history before entering the change again.
- **A 404 on the stock** means no access to the store, or access that has not reached inventory-service yet (a few seconds).
- When the stock cannot be read again, the last numbers and the form stay, so an unanswered change can still be sent again.
- The history is read 20 at a time, newest first, and again whenever the inventory's `updatedAt` changes.
- **The chart** shows the stock on hand after each of the last 5 changes among the loaded history. The stock is read once more after the history;
  only when `updatedAt` and the number on hand are the same as before do both belong together. Otherwise, or with a movement type this
  build does not know, the page shows no chart. The history below it has the same facts as a table.

### 6.5 Shoppers

`features/storefront/account/`; rules in `domain/auth.ts` (`shopperGate`, `shopperOf`) and `domain/customer.ts`; the contract is oms-workspace
`architecture/integration.md` → *REST — customer-service*.

- **"Signed out" only when that is known.** Until `/auth/me` has answered, or when it cannot, the header says "Account", and "Add to cart" asks
  once more and then says that nothing was added. Only a known signed-out shopper is sent to `/login`.
- **After every sign-in** on `/login` or `/sign-up` (`AfterSignIn`, not the forms: the state changes before their call returns) the profile is read:
  none → the profile form with "Not now"; a profile, a failure or no answer within 3 s → on to `next`.
- **A sign-up signs in by itself**, in both apps; when only that fails, the sign-in form says that the account exists.
- **Activity** (BR-USR-17): browsing hardly calls a signed-in endpoint (the number in the cart, §6.6), so what the shopper does (pointer, key, wheel, touch, coming back to the tab) asks `/auth/me`, at most
  every 5 minutes, or 30 s after a failure (`shared/lib/activity.ts`). There is no timer, so an idle page does not keep a session alive, with two exceptions: the list of orders or an order page with an order that waits for the shop, for at most 10 minutes (§6.7), and the checkout page while an order is being placed (§6.8). Nothing is asked
  while signed out.
- **Never another user's profile or cart** (`adapters/http/ownData.ts`): the paths `/v1/customer/me` and `/v1/cart/me` name nobody and the browser may hold someone else's cookie by now. Reads compare
  `customerId` with the user of the page, writes send `X-Expected-User`. A difference shows nothing and asks who is signed in.
- **Saving** sends the `revision` that was loaded. 409 `PROFILE_CHANGED`, or a 404 because it was deleted: the profile is read again, what was typed stays, and the user
  chooses. Without a clear answer: "Save again: that is safe" (the same details again change nothing). `domain/customer.ts` `profileProblem` holds the table;
  what it does not know counts as unclear.
- **Phone numbers** are sent as E.164; a national number is read as Vietnamese (`parsePhone`, one country constant).
- **Checkout** takes name and phone from the profile for the fields that were not touched, and never waits for it.
- **Demo orders** belong to the user id, stay in the browser after a sign-out, and are readable but closed while a session has expired. They keep no recipient, phone,
  address or note. What older builds kept (carts; name, phone and address of the mock sign-in) is removed when the app opens.

### 6.6 The cart

`features/storefront/cart/`, `adapters/http/cart/`; rules in `domain/cart.ts`; the contract is oms-workspace `architecture/integration.md` → *REST — cart-service*.
Prices, totals, stock and flags are the server's; the browser stores nothing of the cart.

- **The number on the icon** comes from every cart answer, and from `/summary` after signing in and when the tab is shown again (at most every 30 s; on the cart
  page every time). No timer, and it does not extend the cart's 7 days (BR-CRT-05). Not known is shown as no number, never as 0.
- **Which answer is newer** (`newerCount`): the version tells for one cart. Between two carts, or a cart and none, only calls that did not overlap have an
  order; when they overlapped the summary is asked once more, and without that answer no number is shown.
- **The cart page loads again** when that number names a newer cart than the one shown (`needsReload`): its own changes, another tab, another device. Once per
  state, so a service that is down is not asked again and again; then "Try again". Also once when the same user is back after the session ended.
- **Quantity:** the number changes at once; one call goes out 400 ms after the last press, one at a time per line and open page, with the last value (`shared/lib/latest.ts`).
  "Remove" drops a value that waits. Going to another page of the app sends it; closing or reloading the tab may lose it; the end of the session drops it. "Check out" waits for all of it.
- **Note of an item** (BR-CRT-09; only with `VITE_REAL_CHECKOUT`, because a demo order reaches no shop): saved 1 s after the last key and when the field is left. One sender
  per line carries quantity and note, with everything of the line that is not saved yet. An answer settles only what was sent: what is typed meanwhile stays. A note of more
  than 100 characters is not cut (that breaks typing Vietnamese) but not sent either, and "Check out" waits; the quantity does not. After a failed save the page shows
  the server's cart and the typed text is gone, also a too long one on the same line.
  The server always wants the quantity, so a note goes out with the one shown at that moment: a change on another device that this page has not loaded yet is overwritten.
- **While an order is being placed** (`status` `CHECKING_OUT`, or 409 `CHECKOUT_IN_PROGRESS`) the page says so and quantity, note, "Remove" and "Check out" are off.
  "Check again" loads the cart; so does showing the tab again once the order is decided (another cart, or a newer version).
- **Add:** one key per press, in memory. After an answer that does not settle the add, pressing again for the same item and quantity sends the same key; anything else, or
  leaving the page, takes a new one, so the first may have been added too: the cart shows it.
- **Checkout (demo):** all checks, then the cart is emptied with the id and version that are shown (409 `CART_CHANGED`: nothing is ordered), then the orders are written
  for the user who placed them. Without a clear answer the page keeps the cart, and pressing again is safe.

### 6.7 The customer's orders

`features/storefront/orders/Customer*`, `adapters/http/orders/customerOrdersService.ts`; rules and texts in `domain/customerOrder.ts`; the contract is oms-workspace
`architecture/integration.md` → *REST — order-service, the customer's orders*. Only with `VITE_REAL_CHECKOUT`; without it `/orders` shows the demo orders. Answers of another
user are refused as in §6.5. Notes, name, phone and address are shown and never stored or logged.

- **Read again** (`useWatch`, `shared/lib/watcher.ts`) when the page opens and whenever the tab is shown; while an order waits for the shop also every 15 s, for at most 10 minutes each time, and never in a
  hidden tab: order-service has few database connections for these reads. These reads
  count as activity, so such a page can keep a session up to 10 minutes longer than the 30 idle minutes of BR-USR-17. An ended session stops them; signing in again after such a failed read begins anew.
- **The list** keeps the older pages and puts the newest page on top (`withNewest`). Only the newest 10 are read again.
- **Cancel** (BR-ORD-09) asks once and needs no reason. The server decides, `canCancel` only shows the button. After a 409 or without a clear answer the order is read before
  anything is said; sending it again is safe. Its answer replaces what is shown, and a read still running is dropped.
- A reason or status this build does not know gets a general text, or is shown as it is.

### 6.8 The real checkout

`features/storefront/checkout/RealCheckoutPage.tsx`, `CheckoutForm.tsx`, `adapters/http/checkout/`; rules and texts in `domain/checkout.ts`; the contract is oms-workspace
`architecture/integration.md` → *The checkout*. Only with `VITE_REAL_CHECKOUT`. Cash on delivery only. Nothing of who receives the order and where is stored, logged or put in a URL.

- **What the page shows** is decided when it opens (`checkoutView`), from the newest checkout and then the cart, in this order: an order that is being placed; the result of the last
  one while it is still news; the form. Another round (after a refusal, or when the cart was not what the page showed) reads both again and asks for new fees. What is typed stays. Once the page has told something newer, an older refusal does not come back. The steps are plain functions in `domain/checkoutStage.ts`.
- **Address** (BR-ORD-15): limits in code points as the services count them; the province is chosen from `domain/provinces.ts` and sent as `city`; the country is one constant.
- **Delivery fees** are asked when a field is left, when the province is chosen and when the form opens with a complete address, one call at a time (`deliveryQuotes.ts`), and shown only for exactly the address in the
  form. Nothing is sent without a fee for every shop, or when a fee came less than half a second before the press: nobody has read it then (BR-PRC-03).
- **Placing** sends the cart's version and `pricesDigest`, so an order with other prices than the page shows is refused (BR-CRT-08); when the page had no current price for an item, the text does not say that a price changed. `placeFailure` says what follows a failure. Without a clear
  answer the form is closed and the server is asked (`whatBecame`). An order that exists is shown. "No order" counts only when it was asked 10 s after the failure, because the lost request may
  still be running; the text stays true if one comes even later ("no order so far … it counts once": the cart's version is the key).
- **Waiting** reads every 2 s, after 10 s every 5 s, after 2 minutes every 15 s, only while the tab is shown (`useWatch`), until it is decided. These reads count as activity and keep the session.
- **The result** says "The shop answers within 5 minutes" only for an order that this page saw being placed within the last minute, or that its own request placed at once, and only for the
  next 4 minutes. Any other one may be old (a tab left open since yesterday) or its age is not known (a lost answer): "Your last order was placed".
- When an earlier request had started the order, the page says that the address of that one counts.

Errors: one `AppError` (status, message, details, `code`, `retryAfterSeconds`, `outcomeUnknown`, `requestId`). 4xx messages from oms-core `ErrorResponse` are user-facing and
shown as-is (incl. 409, 422); **5xx text is never shown** — the user sees a generic message plus a request id, in words for shoppers and sellers (`adapters/http/client.ts`).

Local storage (temporary adapters only; of the session only the user id, in the name of the demo orders and in the orders; no name, phone, address or username): keys `oms-web:v1:*` (when the shape of one store
changes, give that store a new name and migrate, as `seller-workspace-2` does; the prefix is shared by all of them),
guarded reads/writes, cross-tab sync via the `storage` event, read-modify-write per operation.

## 7. Cross-cutting

- **Observability**: every call to our services sends `X-Request-Id`; the services' request filter logs headers, so a
  browser error can be traced. The presigned PUT to file storage sends only its signed headers (`adapters/http/s3/uploader.ts`);
  the upload URL is a bearer link and is never logged or put in an error message. Client error reporting (e.g. to a collector) is a later step.
- **Security**: no secrets in the bundle. The session is an httpOnly cookie of the gateway with
  CSRF protection (§6.1); no token, password or username in storage, URLs or the console; the guards are UX only — the server
  authorizes. Redirects are refused (`redirect: 'manual'`). Merchant text is rendered as text (no `dangerouslySetInnerHTML`); images only from http(s) URLs with
  `referrerPolicy="no-referrer"`. Add a Content-Security-Policy at the edge; its `connect-src` must allow the file
  storage origin of the presigned import upload (cross-origin, allowed by the bucket's CORS rule in the `development`
  repo; https in a real environment).
- **Look** (decision 2026-12-24): one stylesheet, `shared/ui/styles.css`. Colours, radii and fonts are CSS variables with the
  same names in a light and a dark set (the device's setting decides); no colour is written outside that file.
  `styles.test.ts` reads the variables and fails when a text colour has less than 4.5:1 on a background it is used on, or
  a field's outline less than 3:1: a new pair goes into its table. Buttons, pills and fields are at least 44 px
  high; only the chips that copy an id are 28 px. The font is Plus Jakarta Sans (OFL, licence beside the files in `public/fonts`), served by the app: never from another
  host. Below 1100 px the headers take two rows.
- **Seller Centre navigation**: the button in the top bar shows the store and merchant and opens the list of stores, All
  stores, New store, Members (by role) and All merchants; the pills below are the pages of the open store, or of the
  merchant when no store is open.
- **Accessibility**: landmarks, labelled controls, visible focus, no colour-only meaning, reduced-motion respected.
- **Responsive**: 16 px gutters, no horizontal page scroll at 360–390 px (wide tables scroll inside their card).
- **i18n**: English strings in components; extract to a message catalog when a second language is needed.
- **Config** (`app/config.ts`, `.env.example`): `VITE_STOREFRONT_SHOPS_URL`,
  `VITE_STOREFRONT_DEMO`, `VITE_HTTP_TIMEOUT_MS`, `VITE_REAL_CHECKOUT` (default off: the demo checkout and orders. On: the real ones and the note of an item; needs the checkout switches of cart-service and order-service).

## 8. Testing

| Level | What | Command |
|-------|------|---------|
| Domain | import file (.xlsx, 5 MB), money, merchant code, split per store, open-now boundary, stock level (incl. Not available, unknown vs no record), movement effect, stock trend, search, product filters (URL round trip, invalid values, price overlap, currencies, price scale), safe URLs, product form (status moves, limits, prices, no-data-loss round trip, 409 classification) | `npm test` |
| Adapters | DTO → domain mapping on fixtures shaped like the Java DTOs; HTTP client (4xx text, 5xx masking, request id, network errors); import upload (exact size, file-name-only import body, presigned PUT with exactly the signed headers, error messages without the URL, never importing after a failed upload); catalog aggregation (caps, concurrency, status filter, partial failure, dedupe, stock exposure); inventory 404 = no record for shoppers, other errors = unknown; category words (whole words, accents) | `npm test` |
| Session | state after `/auth/me`, guard, 401 policy (repeat, other user, expired, outage, no loop), CSRF, password-change outcomes, several tabs, late answers, texts, nothing in storage; workspace migration | `npm test` |
| Shoppers | what each session state allows, where a sign-in leads, activity (at most every 5 minutes, one at a time, none by itself), phone and name rules, outcomes of a failed save, another user's profile never given, `X-Expected-User` also on a CSRF repeat | `npm test` |
| Cart | texts of all flags and of an unknown one, no number above 5, which count is newer (overlapping calls too), when the page loads again, when an add keeps its key, late answers, another user's cart never given; quantity and note sender with a fake clock; what of an edit is sent and settled; demo checkout: order of the steps, lost answer, user changes meanwhile, no contact data in storage, old carts removed | `npm test` |
| Store orders | time left (wrong browser clock), each 409, lost answer, `ORDER_BUSY`, 404, reasons, a failed decision whose order leaves the list, later and unknown statuses; polling (no overlap, late answers dropped, stopped, goes on after a failure) | `npm test` |
| Customer's orders | text of every reason and of an unknown one, steps, how long it is read again, joining pages, each outcome of a cancel; watching (hidden tab, its time, 404, end of the session, the answer of a write against a running round); paths, `X-Expected-User`, another user's answer never given | `npm test` |
| Checkout | limits of each field, the province list, which checkout is shown (each case), what follows each failure, each step of the page, every refusal code; fees with a fake clock (late answers, address changed back, asked again, too new to order); exact paths and bodies, another user's answer never given | `npm test` |
| Members | role table, who handles whom, every accept outcome, lost answers, texts, sorting, all pages; the code only in the request body | `npm test` |
| Stock changes | when a key is kept or renewed (every state and answer, repeats refused for each reason, late answers), one call per inventory, what is asked before leaving; paths, header, body, cursor; the key on a CSRF repeat | `npm test` |
| Look | contrast of every text colour on its backgrounds, light and dark; same names in both sets; no unknown variable and no colour in a component; fonts from the app itself (`shared/ui/styles.test.ts`) | `npm test` |
| Architecture | dependency rule holds; the checker catches violations | `npm test`, `npm run lint:arch` |
| Types | strict TypeScript | `npm run typecheck` |
| End to end | manual smoke list below (automated E2E later, e.g. Playwright against the dev stack) | — |

Runner: `tsx --test` (Node's test runner); no framework dependency.

**Not verified automatically**: the real backends, the Vite proxy, the production SPA fallback, the import page wiring,
the browser's CORS preflight to file storage, the React wiring of the session (page kept under the sign-in form, leaving the old
user's URL, failed loads run again) and of the account page, the React wiring of the cart and both checkout pages, of both orders pages (reading again, the question before a cancel), the members pages, the stock page, the shop page (slider, Back) and the role checks, and real tabs. Import smoke: choose a .xlsx under 5 MB → Upload and import → products appear
(a too-large or non-.xlsx file is refused before anything is sent). Smoke check
against the dev stack: open `/seller` → create an account → sign in → register merchant → create store → create product → stock appears (Refresh) → receive stock
→ storefront home shows shop + product → filter by category, price and shop, then Back (also right after moving a slider) → add to cart (sign-in form → create an account → name and phone, or Not now → back on the product) → add to cart → write off stock in the Seller Centre → cart flags
the line → fix → checkout creates one order per shop, name and phone filled in. Shopper: edit the profile in two tabs (409: Save mine, Use the saved ones) → delete it in one, save in the other → stop customer-service and save (not known; Save again) → start
it → cart: the same user in a second browser changes a quantity, then focus the first → change it in another tab while the checkout is open, then place (refused, nothing ordered) → stop cart-service: + and "Add to cart" say not known; start it and add again (counts once) → delete the session in Redis, press + (sign-in form; afterwards the server's quantity) → set `carts.last_activity_at` back by 8 days (closed, with the number of items) → with `VITE_REAL_CHECKOUT=true` a note: type with Telex, pause after a space and type on (nothing is lost), press + at once after typing, paste 120 characters, empty it, leave the page while typing, reload, paste 120 characters and remove the item in another tab ("Check out" is free again) → set `carts.status` to `CHECKING_OUT` (everything off; back → Check again) → sign in as someone else in the other tab → "Add to cart" right after a reload → sign out (the Seller Centre too). Session: two tabs, change the password in one while the other has a half-filled form (it stays) → delete the
session in Redis, focus the tab (sign-in form; after signing in the form is still filled) → sign out in one tab (the other follows) →
sign in as someone else (own merchants only). Store orders (while placing is off, insert `PLACED`/`CONFIRMED` orders and a `store_access` row with SQL into a throwaway
database): accept one, reject one, let one time out, accept one in two tabs, expire the session (no calls until signed in again),
leave the tab hidden for more than 10 minutes while orders arrive (title), list more than 50 waiting orders, one item with an `order_lines.note` of 100 characters without spaces and with `<b>` (shown as text, wraps at 360 px, on all three tabs). Customer's orders (`VITE_REAL_CHECKOUT=true`, orders as above with the `customer_id` of the account): accept one while its page is open (shown within 15 s) → cancel one that waits → cancel one in two tabs → accept one and then cancel it in a page opened before ("Too late") → stop order-service and cancel ("not known"), start it and press again → more than 10 orders ("Show more", then a new one) → end the session and sign in again → the address of another customer's order ("not found") → a long note on a phone. Checkout (`VITE_REAL_CHECKOUT=true`, the switches of cart-service and order-service on): order from two shops → hide the tab for more than a minute while an order is placed, and leave a result page open for 5 minutes (both: "Your last order was placed") → switch the checkout of cart-service off and place (the focus is back on the button) → after a refusal cause another message, then press "Try again" in the price warning (the old refusal stays away) → type in the search of a scrolled page (it does not move) → change a price, then place (new total, nothing ordered) → close a shop, then place → stop order-service before typing the address (no fee; start it, ask again) → go offline right after "Place order" and come back (the order is found) → stop cart-service, place, start it (no order found, order again: one order) → two tabs with different addresses (the first counts, the second says so) → order in one tab, open the cart in another ("See your order") → delete the session in Redis while placing and while waiting, sign in again (goes on) → press "Place order" with empty fields, by keyboard and on a phone (the first wrong field has the focus). Members: three accounts; the owner invites a manager, the manager invites
staff, both accept; each sees only what its role allows; two invitations in a row; edit in two tabs (409); remove; revoke, then try the code. Stock: stop inventory-service while a change is on its way → the form
locks → sign out and reload ask first → start it → Send again counts once; STAFF sees the history without the form; the chart ends at the number on hand. Store menu: switch store with the mouse and with Tab, Enter and Escape, also as
a member of more than 50 stores (More stores…). Product edit: change a price and save (version +1) → remove an option
(gone from the page; its stock row becomes "Not orderable" in inventory) → add the same code back (same option id) →
save in two tabs (second gets 409 → Reload latest) → add a code used by another product (409, edits kept) → set every
option "Not on sale" while the product is on sale (422). Currency: a USD option in a VND store asks for its price in VND and cannot be saved without
one; stop stores-service before opening New product (no form; start it → Try again). New store: type small letters in the middle of a code (the caret stays), paste more than 20 characters or a `-` (refused with
a text). Stock not orderable (BR-CAT-04): a product whose stock rows do not exist yet
(e.g. Debezium stopped) → storefront shows "Not available", buttons disabled; a cart line for it is blocked at checkout;
with inventory-service stopped instead → stock unknown, buying not blocked.

## 9. Evolution

1. Public catalog/search API → `HttpCatalogAdapter`; delete aggregation and the shop directory. **Before** step 3.
2. Cart: done (§6.6); the shopper's orders (§6.7) and the real checkout (§6.8) too, behind the switch. The demo goes when real orders open.
3. Staff side of identity: done (§6.1), store orders (§6.2), members, invitations and role-based actions (§6.3) and stock on the store-scoped paths (§6.4) too. Shopper accounts: done (§6.5); a confirmed email and "forgot password" come with ADR 0010 part 2.
4. Split deployables: two Vite entries (or packages) for storefront and Seller Centre; `domain`/`ports`/`adapters`/`shared`
   become a shared package; drop demo mode.
5. Swap the in-house router/async hooks for react-router / TanStack Query (ADR 0001 trigger).

## ADR 0001 — Minimal runtime dependencies for now

**Decision**: runtime dependencies are `react` and `react-dom`. Routing (`shared/lib/router`) and data loading
(`shared/lib/async`) are small in-house modules behind stable function names.
**Why**: small app, backend contracts still moving, every library is a long-term upgrade cost.
**Revisit when**: nested layouts with loaders, shared server-state caching/invalidation, or optimistic updates are
needed — then adopt react-router and TanStack Query; only `shared/lib` and its call sites change.

## Decisions log

| Date | Decision | By |
|------|----------|----|
| 2026-10-27 | Storefront shows only ACTIVE products (not even by direct link); non-ACTIVE shops are reachable but "not taking orders" and are not in feeds (BR-STO-02, BR-CAT-01 → 🟢) | owner |
| 2026-10-27 | Shoppers see stock as a status (In stock / Only N left ≤ 5 / Sold out), never exact counts (new BR-CAT-04) | owner |
| 2026-10-27 | Cart problems are flagged on the line (not removed); checkout blocked until fixed (BR-CRT-03 flagging → 🟢) | owner |
| 2026-10-27 | Max 99 per cart line (BR-CRT-02 → 🟢) | owner |
| 2026-10-27 | Storefront shop list = featured-shops file + demo mode (same-browser Seller Centre stores) | owner |
| 2026-10-27 | Collection page: members listed A→Z with Remove; the "Add products" picker lists only products not in the collection (`notInCollectionId`), all statuses with a badge | owner |
| 2026-10-29 | Product edit page (full replace with version, stores-service#48); create form gets the same limits; prices step 1 đồng (VND) / 0.01 (other currencies); weight step 0.01. Prices stay JS numbers (exact up to 2^53, far above real VND prices) | owner (plan approved) |
| 2026-11-05 | A SKU without an inventory record (or INACTIVE) is shown as Not available and cannot be ordered (BR-CAT-04 revised); the Seller Centre lists order holds (`RESERVE`, `RESERVE_RELEASE`, `RESERVE_EXPIRE`) without a +/− sign (BR-INV-05) | owner |
| 2026-12-23 | Staff sign in on `/seller` through oms-gateway; merchants and stores come from the member's lists, "open by ID" and remembered merchants are gone; a page survives an expired session for the same user, a sign-out clears it | owner (plan approved) |
| 2026-12-24 | Stock is read and adjusted on the store-scoped paths, each change with an idempotency key kept in memory until it is settled (BR-INV-12, §6.4); a key lost by a sign-out in another tab is accepted | owner (plan approved) |
| 2026-12-24 | New look on every page (purple, Plus Jakarta Sans, rounded cards, pills instead of the sidebar); dark mode stays, with a dark version of the new colours | owner (preview and plan approved) |
| 2026-12-24 | Shop page with filters by price, shop and category instead of banners; four categories (Coffee, Clothing, Home, Tech) as word lists until a category API exists, instead of eight food buttons; stock page with a chart of the last changes | owner (preview and plan approved) |
| 2026-12-25 | Real shopper accounts, one session with the Seller Centre (BR-USR-14, §6.5). Proposed with the PR, accepted when the owner merges it: a sign-up signs in by itself in both apps; without a profile its form comes after signing in, with "Not now"; demo orders keep no contact data, so My orders shows no address | proposed |
| 2026-12-25 | The cart is on the server (BR-CRT-05, §6.6). Old browser carts are dropped; "−" stops at 1, "Remove" removes; the demo checkout empties the real cart; the pages of a closed shop no longer offer pre-order (not built, BR-STO-06) | owner (plan approved) |
