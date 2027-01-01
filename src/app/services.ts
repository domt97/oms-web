import { createAggregatingCatalog } from '../adapters/catalog/aggregatingCatalog';
import { createShopDirectory } from '../adapters/catalog/shopDirectory';
import { createAuthAdapter, createAuthChannel } from '../adapters/http/auth/authService';
import { createCartAdapter } from '../adapters/http/cart/cartService';
import { createCsrfTokens, createHttpClient } from '../adapters/http/client';
import { createProfileAdapter } from '../adapters/http/customer/customerService';
import { createInventoryAdapter, createShopperStockAdapter } from '../adapters/http/inventory/inventoryService';
import { createCheckoutAdapter } from '../adapters/http/checkout/checkoutService';
import { createCustomerOrderAdapter } from '../adapters/http/orders/customerOrdersService';
import { createStoreOrderAdapter } from '../adapters/http/orders/ordersService';
import { createProductImportAdapter } from '../adapters/http/productImport';
import { createPresignedUploader } from '../adapters/http/s3/uploader';
import { createInvitationAdapter, createMemberAdapter } from '../adapters/http/stores/membersService';
import {
  createCollectionAdapter,
  createImportUploadClient,
  createMembershipAdapter,
  createMerchantAdapter,
  createProductAdapter,
  createStoreAdapter,
} from '../adapters/http/stores/storesService';
import { createLocalOrders, createLocalWorkspace, forgetOldShopperData } from '../adapters/local/localAdapters';
import { createStaticCategories } from '../adapters/static/categories';
import type { OrderPort, Services } from '../ports';
import type { AppConfig } from './config';

/**
 * Composition root: the only place that knows which adapter implements which port.
 * Replacing a temporary adapter (catalog, orders) is a change here and in adapters/ only.
 */
export function createServices(config: AppConfig): Services {
  const timeoutMs = config.httpTimeoutMs;
  const csrf = createCsrfTokens();
  // Two clients: only the /v1 calls ask the session what a 401 means.
  const auth = createAuthAdapter(createHttpClient({ timeoutMs, csrf }), { channel: createAuthChannel() });
  const http = createHttpClient({ timeoutMs, csrf, session: auth.session });

  const merchants = createMerchantAdapter(http);
  const stores = createStoreAdapter(http);
  const products = createProductAdapter(http);
  const productImport = createProductImportAdapter(createImportUploadClient(http), createPresignedUploader());
  const collections = createCollectionAdapter(http);
  const inventory = createInventoryAdapter(http);
  const workspace = createLocalWorkspace();

  const directory = createShopDirectory({
    configUrl: config.storefrontShopsUrl,
    demoWorkspace: config.storefrontDemo ? workspace : undefined,
  });
  const catalog = createAggregatingCatalog({ directory, stores, products, stock: createShopperStockAdapter(http) });

  forgetOldShopperData();
  const userChanged = () => void auth.refresh();
  const cart = createCartAdapter(http, auth, userChanged);
  let demoOrders: OrderPort | undefined;

  return {
    catalog,
    categories: createStaticCategories(),
    cart,
    // Made by the demo pages when they ask for it: with the real checkout nobody does.
    get orders() {
      return (demoOrders ??= createLocalOrders(auth, cart));
    },
    customerOrders: createCustomerOrderAdapter(http, userChanged),
    checkout: createCheckoutAdapter(http, userChanged),
    profile: createProfileAdapter(http, userChanged),
    auth,
    memberships: createMembershipAdapter(http),
    members: createMemberAdapter(http),
    invitations: createInvitationAdapter(http),
    storeOrders: createStoreOrderAdapter(http),
    merchants,
    stores,
    products,
    productImport,
    collections,
    inventory,
    workspace,
    flags: { demo: config.storefrontDemo, realCheckout: config.realCheckout },
  };
}
