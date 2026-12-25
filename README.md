# oms-web

Browser front end of the OMS marketplace (React 19 + TypeScript + Vite), in English.

| App | URL | For |
|-----|-----|-----|
| **Storefront** | `/` | Shoppers: products with search and filters, shops, product, cart across shops, checkout (one order per shop), my orders |
| **Seller Centre** | `/seller` | Merchant staff (sign-in needed): register, stores, products & stock, collections, settings & hours, closures |

Architecture, rules and limits: **[docs/architecture.md](docs/architecture.md)**. System docs: [`oms-workspace`](https://github.com/domt97/oms-workspace).

## Run

```bash
npm install
npm run dev            # http://localhost:5173  (Seller Centre: http://localhost:5173/seller)
```

Start the backends first (`development` infra with Keycloak and Redis, then stores-service, inventory-service, customer-service, cart-service,
auth-service and oms-gateway with the `localdev` profile). The dev server proxies `/v1/` and `/auth/` → oms-gateway `:8078`, so the API
needs no CORS setup; it must run on port 5173, the only origin the gateway accepts locally. The product
import uploads the file straight to LocalStack (`http://localhost:4566`) with a presigned URL; the `development` Terraform
allows that origin (`web_origins`). Other hosts:
copy `.env.example` to `.env`.

Try it: open `/seller`, create an account and sign in, register a merchant, create a store and a product, press **Refresh** until stock appears,
receive some stock, then open `/` — the shop and product are listed (demo mode), open the product,
add it to the cart and check out (demo) with the same account.

## Scripts

| Command | Does |
|---------|------|
| `npm run dev` | Vite dev server with API proxy |
| `npm run check` | typecheck + architecture rule + tests |
| `npm test` | unit tests (domain, adapters, architecture) with Node's test runner via `tsx` |
| `npm run lint:arch` | dependency rule between layers (`scripts/check-architecture.mjs`) |
| `npm run build` | `check`, then production build to `dist/` |

## Deploying `dist/`

Serve it behind a reverse proxy that routes `/v1/` and `/auth/` to oms-gateway (same origin) and returns
`index.html` for unknown paths **except** these two. Set `VITE_STOREFRONT_DEMO=false` and list real shops in
`storefront-shops.json` (`{"shops": [{"merchantId": "…", "storeId": "…", "name": "…"}]}`).

## What is real and what is temporary

| Real (backend) | Temporary (front end, replaceable behind a port) |
|----------------|--------------------------------------------------|
| One sign-in for shoppers and staff, sign-up, change password; the shopper's name and phone; the shopper's cart; the member's merchants and stores; settings, hours, closures, products, collections, stock and movements | Storefront catalog = aggregation over a bounded list of shops (no public catalog API yet) |
| | Categories: static word lists |
| | Checkout and the shopper's orders: a demo, kept in the browser; placing one empties the cart, reserves no stock and notifies no shop |
| | Seller list of closures: remembered in the browser (no list API yet) |

Backend gaps the UI works around are listed in `docs/architecture.md` §1 and §4.
