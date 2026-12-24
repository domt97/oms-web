import type { Inventory, StockMovement, StockMovementType } from '../../../domain/inventory';
import type { InventoryPort, ShopperStockPort } from '../../../ports';
import { SEND_AGAIN_MESSAGE, type HttpClient } from '../client';
import { AppError, toAppError } from '../../../domain/errors';

// inventory-service, port 8058 (proxied at /v1/inventory).

interface InventoryDetailResponse {
  id: string;
  productId: string;
  sku: string;
  merchantId: string;
  storeId: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  status: 'ACTIVE' | 'INACTIVE';
  updatedAt: string;
}

interface StockMovementResponse {
  id: number;
  inventoryId: string;
  /** Raw from the backend: a type this build does not know yet is shown as its code. */
  type: StockMovementType | (string & {});
  quantity: number;
  referenceType?: string | null;
  reason?: string | null;
  createdAt: string;
}

const toInventory = (d: InventoryDetailResponse): Inventory => ({ ...d });
const toMovement = (d: StockMovementResponse): StockMovement => ({ ...d });

interface StockMovementPageResponse {
  items: StockMovementResponse[];
  nextCursor?: string | null;
}

/** The anonymous read of the storefront: it takes no merchant (open question 6). */
export function createShopperStockAdapter(http: HttpClient): ShopperStockPort {
  return {
    // inventory-service answers 404 when the product has no inventory record at all (LoadInventoryService): that is a
    // fact (nothing orderable, BR-CAT-04), not a failure. Other errors stay errors (stock unknown, not blocking).
    byProduct: async (productId) => {
      try {
        return (await http.get<InventoryDetailResponse[]>(`/v1/inventory/inventories/products/${encodeURIComponent(productId)}`)).map(toInventory);
      } catch (e) {
        if (toAppError(e).isNotFound) return [];
        throw e;
      }
    },
  };
}

/** The store-scoped endpoints: a 404 here means that the user may not act for the store, so it stays an error. */
export function createInventoryAdapter(http: HttpClient): InventoryPort {
  const store = (merchantId: string, storeId: string) => `/v1/inventory/merchants/${encodeURIComponent(merchantId)}/stores/${encodeURIComponent(storeId)}`;
  const inventory = (merchantId: string, storeId: string, id: string) => `${store(merchantId, storeId)}/inventories/${encodeURIComponent(id)}`;
  return {
    byProduct: async (merchantId, storeId, productId) =>
      (await http.get<InventoryDetailResponse[]>(`${store(merchantId, storeId)}/products/${encodeURIComponent(productId)}/inventories`)).map(toInventory),
    movements: async (merchantId, storeId, inventoryId, after) => {
      const page = await http.get<StockMovementPageResponse>(`${inventory(merchantId, storeId, inventoryId)}/stock-movements`, { pageSize: 20, after });
      return { items: page.items.map(toMovement), next: page.nextCursor ?? undefined };
    },
    // Always the same body for the same change: the server compares the content of a repeated key.
    adjust: async (merchantId, storeId, inventoryId, change, key) => {
      const saved = await http.post<InventoryDetailResponse | undefined>(
        `${inventory(merchantId, storeId, inventoryId)}/stock-adjustments`,
        { movementType: change.type, quantity: change.quantity, reason: change.reason, referenceType: 'MANUAL' },
        undefined,
        { idempotencyKey: key },
      );
      // A 200 ends the key, so it must be the service's own and not, say, the page of a proxy.
      if (saved?.id !== inventoryId) throw new AppError(0, `Unexpected answer. ${SEND_AGAIN_MESSAGE}`, [], { outcomeUnknown: true });
      return toInventory(saved);
    },
  };
}
