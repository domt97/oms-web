import { addLine, setLineQuantity, type CartLine } from '../../domain/cart';
import { shopperOf, type AuthState } from '../../domain/auth';
import { AppError } from '../../domain/errors';
import { phoneProblem } from '../../domain/customer';
import { splitIntoOrders, type Order } from '../../domain/order';
import type { CartPort, Observable, OrderPort, SellerWorkspacePort, WorkspaceState } from '../../ports';
import { createPersistentStore, isArray, isObject, newId, removeStored, takeStored, type PersistentStore } from './storage';

// TEMPORARY adapters until cart-service and the shopper's side of order-service exist (docs/architecture.md §4).

/** The session, as far as these adapters need it. */
type Session = Observable<AuthState>;

/**
 * Until customers had real accounts a mock one was kept here: name and phone, and by phone number a cart and orders with
 * the address. All of it goes.
 */
export function forgetMockShoppers(): void {
  removeStored((name) => name === 'session' || name.startsWith('cart:mock-') || name.startsWith('orders:mock-'));
}

/**
 * Per-customer store that follows the session: BR-CRT-01 (one cart per logged-in customer), so another user never sees
 * this one's cart. Signed out = empty; writable only while signed in.
 */
function perCustomer<T>(session: Session, name: string, initial: T, isValid: (v: unknown) => v is T) {
  const stores = new Map<string, PersistentStore<T>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const storeOf = (userId: string): PersistentStore<T> => {
    let s = stores.get(userId);
    if (!s) {
      s = createPersistentStore<T>(`${name}:${userId}`, initial, isValid);
      s.subscribe(notify);
      stores.set(userId, s);
    }
    return s;
  };
  session.subscribe(notify);
  return {
    get: (): T => {
      const shopper = shopperOf(session.get());
      return shopper ? storeOf(shopper.userId).get() : initial;
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    update(fn: (t: T) => T) {
      const shopper = shopperOf(session.get());
      if (!shopper?.mayWrite) throw new AppError(401, 'Sign in to use the cart.');
      storeOf(shopper.userId).update(fn);
    },
  };
}

export function createLocalCart(session: Session): CartPort {
  const empty: CartLine[] = [];
  const store = perCustomer<CartLine[]>(session, 'cart', empty, isArray);
  return {
    get: store.get,
    subscribe: store.subscribe,
    add: (line, available) => store.update((lines) => addLine(lines, line, available)),
    setQuantity: (skuId, quantity) => store.update((lines) => setLineQuantity(lines, skuId, quantity)),
    remove: (skuId) => store.update((lines) => lines.filter((l) => l.skuId !== skuId)),
    clear: () => store.update(() => []),
  };
}

/**
 * MOCK order placement: splits per store (BR-ORD-01) and keeps orders in the browser.
 * Who receives them and where is not kept.
 * It does NOT validate or reserve stock, is not all-or-nothing (BR-ORD-14) and has no delivery fee (BR-PRC-03).
 */
export function createLocalOrders(session: Session, cart: CartPort): OrderPort {
  const empty: Order[] = [];
  const store = perCustomer<Order[]>(session, 'orders', empty, isArray);
  let inFlight = false;
  return {
    get: store.get,
    subscribe: store.subscribe,
    async checkout(req) {
      const shopper = shopperOf(session.get());
      if (!shopper?.mayWrite || shopper.userId !== req.customerId) throw new AppError(401, 'Sign in to place an order.');
      if (req.lines.length === 0) throw new AppError(400, 'Your cart is empty.');
      const wrongPhone = phoneProblem(req.delivery.phone);
      if (wrongPhone) throw new AppError(400, wrongPhone);
      if (inFlight) throw new AppError(409, 'Your order is already being placed.');
      inFlight = true;
      try {
        const orders = splitIntoOrders(req, { checkoutId: newId(), newId, now: new Date().toISOString() });
        store.update((all) => [...orders, ...all]);
        cart.clear();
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
