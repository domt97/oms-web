# oms-web — front end of the OMS

Part of the OMS. System-wide map, rules and the other services: **`oms-workspace`**
(https://github.com/domt97/oms-workspace — `CLAUDE.md`, `architecture/`). Full architecture of this repo:
**`docs/architecture.md`** — read the section you touch before changing code; this file is only the short version.

## Owns

Shopper storefront at `/` and Seller Centre at `/seller` (React 19 + TypeScript, Vite, dev port **5173**). It owns no
data: merchants, stores, products, collections and stock come from stores-service (`/v1/store/`) and inventory-service
(`/v1/inventory/`), a store's orders and, with `VITE_REAL_CHECKOUT`, the shopper's own orders and delivery fees from order-service (`/v1/order/`), the shopper's name and phone from customer-service (`/v1/customer/me`), the shopper's cart and, with that switch, the checkout from cart-service (`/v1/cart/me`), and the session of shoppers and staff from oms-gateway (`/auth/`), all through oms-gateway on one origin; the one exception is the product import file, which the browser uploads straight to
file storage (S3, LocalStack locally) with a presigned URL from stores-service (`adapters/http/s3/uploader.ts`). Without that switch the checkout and the shopper's orders, and always the seller's list of closures, are
browser-local stand-ins behind ports until the backend has them (`docs/architecture.md` §4, §9).

## Layers (enforced by `npm run lint:arch`)

`src/domain` (pure TypeScript rules) ← `ports` ← `adapters` (`http/auth`, `http/customer`, `http/cart`, `http/stores`, `http/orders`, `http/inventory`, `http/s3`, `catalog`,
`local`, `static`); `shared` (router, hooks, UI kit, account forms); `features/storefront` and `features/seller`; `app` (composition root).
The import table is in `docs/architecture.md` §2. The three rules that matter most:

- Features never import `adapters/` or `app/`; they get ports through `useServices()`. Only `app/services.ts` builds adapters.
- The two apps never import each other; shared pieces go to `shared/` (UI) or `domain/` (rules).
- Backend DTOs stop at the adapter: `adapters/http/stores/dto.ts` mirrors the Java DTOs, `mappers.ts` turns them into
  domain models.

## Changing things — checklist

1. **Rule** (money, cart, stock level, form limits): `src/domain`, with a test next to it. No React, fetch or storage there.
2. **New or changed backend call**: DTO and mapper in `adapters/http/<service>/`, method on a port in `ports/index.ts`,
   wiring in `app/services.ts`. Then update the *Front-end consumers* table in `oms-workspace/architecture/integration.md`
   in the same piece of work: backend changes are checked against that table.
3. **Replacing a stand-in with a real service**: write the HTTP adapter for the same port and swap it in
   `app/services.ts`; features do not change. Order of replacement: `docs/architecture.md` §9.
4. **New dependency**: avoid it (ADR 0001 in `docs/architecture.md`); if needed, add it to the allowed packages in
   `scripts/check-architecture.mjs` for the layer that may use it.
5. **An action not every role may do** (BR-USR-06): add it to `domain/membership.ts` and hide it with `useMay` or `<Only>`.
6. **Session, 401, CSRF, tabs**: read `docs/architecture.md` §6.1 (shoppers: §6.5, cart: §6.6) first; decisions go into `domain/auth.ts` with a test.
   Never put a token, password, username, name, phone, address or invitation code in storage, a URL or the console.
7. **Docs**: a new rule, port, limit or decision goes into `docs/architecture.md` in the same PR.

## Tests and checks

`npm run check` = typecheck + layer rule + unit tests (`tsx --test`, files `src/**/*.test.ts`). Run it before saying a
change is done; CI runs `npm run build` (the same checks, then the Vite build) on Node 22.
Not checked automatically: the real backends, the Vite proxy and the production SPA fallback — use the smoke list in
`docs/architecture.md` §8 against the dev stack when a change touches them.

## Git workflow

Branch **from `develop`** and open PRs **into `develop`** (`feature/...`, `fix/...`, `docs/...`).
`master` only receives `develop` through release PRs — never target `master` directly.

## Build & run

`npm install`, `npm run dev` → http://localhost:5173. Start the `development` infra (with Keycloak and Redis),
stores-service, inventory-service, order-service, customer-service, cart-service, auth-service and oms-gateway (profile `localdev`) first; the dev server proxies to the gateway on `:8078`
and needs port 5173 itself. Other hosts and app config: `.env.example`.

## Pitfalls

- `package-lock.json` is committed and CI installs with `npm ci`. After changing a dependency, commit the lockfile too.
  Regenerate it from scratch (`rm -rf node_modules package-lock.json && npm install`) if it only lists the binaries of
  your own platform (`@rollup/rollup-*`, `@esbuild/*`): CI runs on Linux and the build fails without them.
- A merchant registered without a signed-in user has no OWNER and is in nobody's list: register again or let the platform
  admin assign one.
- The storefront reads merchant-scoped seller endpoints until a public catalog exists (`docs/architecture.md` §4.3).
  A backend change to their path, auth or page size breaks it.
- `VITE_*` values are read at build time; `VITE_STOREFRONT_DEMO` defaults to true in dev and false in builds.
