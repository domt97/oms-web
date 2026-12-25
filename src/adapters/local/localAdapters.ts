import { shopperOf, type AuthState } from '../../domain/auth';
import { AppError } from '../../domain/errors';
import { phoneProblem } from '../../domain/customer';
import { splitIntoOrders, type Order } from '../../domain/order';
import type { CartPort, Observable, OrderPort, SellerWorkspacePort, WorkspaceState } from '../../ports';
import { createPersistentStore, isArray, isObject, newId, removeStored, takeStored, type PersistentStore } from './storage';

// TEMPORARY adapters until the shopper's side of order-service exists (docs/architecture.md §4).

/**
 * What older builds kept here goes: the carts, which are on the server now (dropped, not moved: ADR 0011 K5), and of the mock
 * sign-in the name and phone, and by phone number the orders with the address.
 */
export function forgetOldShopperData(): void {
  removeStored((name) => name === 'session' || name.startsWith('cart:') || name.startsWith('orders:mock-'));
}

/**
 * MOCK order placement: empties the cart on the server, splits per store (BR-ORD-01) and keeps the orders in the browser, per
 * customer, so another user never sees them. Who receives them and where is not kept.
 * It does NOT reserve stock, is not all-or-nothing (BR-ORD-14) and has no delivery fee (BR-PRC-03).
 */
export function createLocalOrders(session: Observable<AuthState>, cart: Pick<CartPort, 'clear'>): OrderPort {
  const none: Order[] = [];
  const stores = new Map<string, PersistentStore<Order[]>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const storeOf = (userId: string): PersistentStore<Order[]> => {
    let s = stores.get(userId);
    if (!s) {
      s = createPersistentStore<Order[]>(`orders:${userId}`, none, isArray);
      s.subscribe(notify);
      stores.set(userId, s);
    }
    return s;
  };
  session.subscribe(notify);
  let inFlight = false;
  return {
    get: () => {
      const shopper = shopperOf(session.get());
      return shopper ? storeOf(shopper.userId).get() : none;
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async checkout(req) {
      // Every check comes first: once the cart is empty, the orders must be written.
      const shopper = shopperOf(session.get());
      if (!shopper?.mayWrite || shopper.userId !== req.customerId) throw new AppError(401, 'Sign in to place an order.');
      const { cartId, version, stores: shops } = req.cart;
      if (cartId === undefined || version === undefined || shops.length === 0) throw new AppError(400, 'Your cart is empty.');
      if (req.cart.checkoutBlocked) throw new AppError(409, 'Some items need attention.');
      const wrongPhone = phoneProblem(req.delivery.phone);
      if (wrongPhone) throw new AppError(400, wrongPhone);
      if (inFlight) throw new AppError(409, 'Your order is already being placed.');
      inFlight = true;
      try {
        await cart.clear(req.customerId, cartId, version);
        const orders = splitIntoOrders(req, { checkoutId: newId(), newId, now: new Date().toISOString() });
        // For the customer who ordered, whoever is signed in by now.
        storeOf(req.customerId).update((all) => [...orders, ...all]);
        return orders;
      } finally {
        inFlight = false;
      }
    },
  };
}

const emptyWorkspace: WorkspaceState = { stores: [], closures: {} };

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return [item, ...list.filter((x) => x.id !== item.id)];
}

const isWorkspace = (v: unknown): v is WorkspaceState => isObject<WorkspaceState>(v) && Array.isArray(v.stores) && isObject(v.closures);

/** Version 1 also held the merchants typed in by id; sign-in replaced them. Its key goes. */
function fromVersion1(): WorkspaceState {
  const old = takeStored('seller-workspace');
  if (!isObject<Partial<WorkspaceState>>(old)) return emptyWorkspace;
  return { stores: Array.isArray(old.stores) ? old.stores : [], closures: isObject<WorkspaceState['closures']>(old.closures) ? old.closures : {} };
}

/** Remembers what the backend cannot list yet (closures), and stores for the demo storefront. */
export function createLocalWorkspace(): SellerWorkspacePort {
  const store = createPersistentStore<WorkspaceState>('seller-workspace-2', emptyWorkspace, isWorkspace);
  const old = fromVersion1();
  if (old !== emptyWorkspace && store.get() === emptyWorkspace) store.set(old);
  return {
    get: store.get,
    subscribe: store.subscribe,
    rememberStore: (st) => store.update((s) => ({ ...s, stores: upsert(s.stores, st) })),
    rememberClosure: (a) => store.update((s) => ({ ...s, closures: { ...s.closures, [a.storeId]: upsert(s.closures[a.storeId] ?? [], a) } })),
  };
}
