// Ports: what the UI needs, independent of where data comes from (HTTP, mock, storage).
// Features depend on these interfaces only; app/services.ts picks the adapters.

import type { AddedLine, Cart, CartCount, CartItem, LineUpdate } from '../domain/cart';
import type { Category, Collection, Page, Product, ProductSummary } from '../domain/catalog';
import type { Profile, ProfileDetails } from '../domain/customer';
import type { CustomerOrder } from '../domain/customerOrder';
import type { Checkout, CheckoutStart, DeliveryAddress, DeliveryQuote } from '../domain/checkout';
import type { Inventory, StockBySku, StockMovement } from '../domain/inventory';
import type { StockChange } from '../domain/stockAdjustment';
import type { AuthState, PasswordChange } from '../domain/auth';
import type { GrantedRole, Invitation, Member, NewInvitation } from '../domain/members';
import type { MemberStore, Membership } from '../domain/membership';
import type { Merchant } from '../domain/merchant';
import type { StaffRejectReason, StoreOrder, StoreOrderList } from '../domain/storeOrder';
import type { ProductUpdate } from '../domain/productForm';
import type { CheckoutRequest, Order } from '../domain/order';
import type { Address, AvailabilityType, BusinessHour, ShopRef, Store, StoreAvailability, StoreConfig } from '../domain/store';

/** Something a component can subscribe to (local state owned by an adapter). */
export interface Observable<T> {
  get(): T;
  subscribe(listener: () => void): () => void;
}

// ---------------- storefront ----------------

export interface ProductCard extends ProductSummary {
  merchantId: string;
  shopName: string;
}

export interface Shop extends ShopRef {
  /** Loaded store; missing when it could not be loaded (see `error`). */
  store?: Store;
  error?: string;
}

/** Result of a fan-out over several shops: may be partial. */
export interface CatalogResult<T> {
  items: T[];
  shopsSearched: number;
  shopsFailed: number;
}

/**
 * Storefront read model. TEMPORARY implementation aggregates merchant-scoped stores-service calls
 * over a bounded list of shops (docs/architecture.md §4.1); a public catalog API will replace it.
 */
export interface CatalogPort {
  /** Shops shown to shoppers (only ACTIVE stores are listed). */
  listShops(): Promise<CatalogResult<Shop>>;
  getShop(merchantId: string, storeId: string): Promise<Store>;
  /** On-sale products of one shop, newest first. Pages may be short (client-side status filter). */
  shopProducts(merchantId: string, storeId: string, page: number): Promise<Page<ProductCard>>;
  /** The newest on-sale products of the ACTIVE shops that match the text ('' = all of them), newest first. */
  search(query: string): Promise<CatalogResult<ProductCard>>;
  getProduct(merchantId: string, storeId: string, productId: string): Promise<Product>;
  /** Available quantity per SKU code; undefined = unknown. Never exposes on-hand or reserved counts. */
  stock(productId: string): Promise<StockBySku>;
}

/** Where the storefront's shop list comes from until a public catalog exists. */
export interface ShopDirectoryPort {
  list(): Promise<ShopRef[]>;
}

/** The one stock read open to shoppers (no session). Only the catalog uses it. */
export interface ShopperStockPort {
  /** Empty when the product has no inventory record. */
  byProduct(productId: string): Promise<Inventory[]>;
}

export interface CategoryPort {
  list(): Category[];
}

/**
 * The signed-in customer's cart on the server (BR-CRT-01, 05). Observed: how much is in it, as far as known (undefined = not known,
 * or nobody signed in). `userId` is the user the page was loaded for: when someone else is signed in by now, every call rejects with
 * SIGNED_IN_USER_CHANGED and gives or changes nothing.
 */
export interface CartPort extends Observable<CartCount | undefined> {
  /** Asks for the count; the 7 days of the cart go on. Never rejects, false = nobody signed in or no answer. */
  refreshCount(): Promise<boolean>;
  /** With current prices and flags. Counts as activity (BR-CRT-05). */
  load(userId: string): Promise<Cart>;
  /** Counts once per `key`, a UUID; `domain/cart.ts` `nextAdd` says which one. Undefined: added by an earlier try and removed since. */
  add(userId: string, item: CartItem, key: string): Promise<AddedLine | undefined>;
  /** Both may be sent again. They give the state after the change. */
  updateLine(userId: string, lineId: string, update: LineUpdate): Promise<CartCount>;
  remove(userId: string, lineId: string): Promise<CartCount>;
  /** Empties the cart as it was shown; 409 CART_CHANGED when it is not that any more. Also succeeds when it is empty already. */
  clear(userId: string, cartId: string, version: number): Promise<void>;
}

/**
 * The signed-in customer's own orders at the shops. `userId` is the user the page was loaded for: when someone else is signed in by now,
 * every call rejects with SIGNED_IN_USER_CHANGED and gives or changes nothing.
 */
export interface CustomerOrderPort {
  /** Newest first, one entry per shop of a checkout, without the delivery details. */
  list(userId: string, after?: string): Promise<{ items: CustomerOrder[]; next?: string }>;
  get(userId: string, orderId: string): Promise<CustomerOrder>;
  /** 409 when the shop has decided; may be sent again. */
  cancel(userId: string, orderId: string): Promise<CustomerOrder>;
}

/** The real checkout (integration.md → The checkout). `userId` as in `CustomerOrderPort`. */
export interface CheckoutPort {
  /** The delivery fee of each shop. Saves nothing. */
  quotes(address: DeliveryAddress, stores: Array<{ merchantId: string; storeId: string }>): Promise<DeliveryQuote[]>;
  /** Counts once per cart and version. Without a clear answer only `newest` tells whether it has started. */
  place(userId: string, start: CheckoutStart): Promise<Checkout>;
  /** The customer's newest checkout; a decided one for 30 days. */
  newest(userId: string): Promise<Checkout | undefined>;
}

/** Demo orders of this browser. */
export interface OrderPort extends Observable<Order[]> {
  /** Empties the cart that is shown, then places one order per store (BR-ORD-01). Orders of the signed-in customer only. */
  checkout(req: CheckoutRequest): Promise<Order[]>;
}

/**
 * The signed-in customer's own profile. `userId` is the user the page was loaded for: when someone else is signed in by
 * now, every call rejects with SIGNED_IN_USER_CHANGED and gives or changes nothing.
 */
export interface ProfilePort {
  /** Undefined when there is none yet. */
  get(userId: string): Promise<Profile | undefined>;
  /** `revision` of the profile that was loaded; none = there was none. The same details again change nothing. */
  save(userId: string, details: ProfileDetails, revision?: string): Promise<Profile>;
  remove(userId: string): Promise<void>;
}

// ---------------- both apps ----------------

/**
 * The session of shoppers and staff (ADR 0009, 0010 in oms-workspace). In memory only. Rejects with an AppError; `domain/auth.ts`
 * `accountError` turns it into text for the form.
 */
export interface AuthPort extends Observable<AuthState> {
  /** Asks who is signed in; never rejects, false = no answer. After the first answer an outage changes nothing. */
  refresh(): Promise<boolean>;
  login(username: string, password: string): Promise<void>;
  /** Creates the account; does not sign in. */
  signUp(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  signOutEverywhere(): Promise<void>;
  /** An unclear outcome rejects with code PASSWORD_CHANGE_UNKNOWN and signs out. */
  changePassword(currentPassword: string, newPassword: string): Promise<PasswordChange>;
}

// ---------------- seller centre ----------------

export interface KeysetPage<T> {
  items: T[];
  /** Cursor of the next page; missing on the last one. */
  next?: string;
}

/** What the signed-in user may work on. */
export interface MembershipPort {
  mine(after?: string): Promise<KeysetPage<Membership>>;
  /** Rejects with 404 when the user is not a member of the merchant. */
  stores(merchantId: string, after?: string): Promise<KeysetPage<MemberStore>>;
}

/** The merchant's members, as far as the user may see them (BR-USR-06). */
export interface MemberPort {
  /** In no useful order. */
  list(merchantId: string, after?: string): Promise<KeysetPage<Member>>;
  /** Replaces role and stores; 409 MEMBER_CHANGED for an old `version`. The same values again change nothing. */
  edit(merchantId: string, memberId: string, input: { role: GrantedRole; storeIds: string[]; version: number }): Promise<Member>;
  remove(merchantId: string, memberId: string): Promise<void>;
}

export interface InvitationPort {
  /** In no useful order; never the code. */
  list(merchantId: string, after?: string): Promise<KeysetPage<Invitation>>;
  /** The only time the code is given. */
  create(merchantId: string, role: GrantedRole, storeIds: string[]): Promise<NewInvitation>;
  revoke(merchantId: string, invitationId: string): Promise<void>;
  /** The code names the merchant. */
  accept(code: string): Promise<{ merchantId: string }>;
}

/** The orders of one store (order-service). Rejects with 404 when the user may not work on the store's orders. */
export interface StoreOrderPort {
  /** Waiting ones by deadline, soonest first; decided ones latest first. `serverTime`: to count down the deadline. */
  list(merchantId: string, storeId: string, list: StoreOrderList, after?: string): Promise<KeysetPage<StoreOrder> & { serverTime: string }>;
  get(merchantId: string, storeId: string, orderId: string): Promise<StoreOrder>;
  /** Both may be sent again: an order decided that way already is answered as it is. 409 = decided otherwise. */
  accept(merchantId: string, storeId: string, orderId: string): Promise<StoreOrder>;
  reject(merchantId: string, storeId: string, orderId: string, reason: StaffRejectReason): Promise<StoreOrder>;
}

export interface CreateStoreInput {
  code: string;
  name: string;
  email?: string;
  phone?: string;
  address: Address;
  config: Omit<StoreConfig, 'openingTime' | 'closingTime'>;
  businessHours: BusinessHour[];
}

export interface CreateProductInput {
  name: string;
  description?: string;
  skus: Array<{ sku: string; name?: string; price: number; currency: string; weight?: number }>;
  images: Array<{ imageUrl: string; displayOrder: number }>;
}

/** See domain/productForm.ts `toUpdateInput`: a full replace, every field must be sent. */
export type UpdateProductInput = ProductUpdate;

export interface ImportResult {
  ok: boolean;
  totalRecords?: number | null;
  errorMessage?: string | null;
}

export interface MerchantPort {
  register(code: string, name: string): Promise<Merchant>;
  get(merchantId: string): Promise<Merchant>;
}

export interface StorePort {
  create(merchantId: string, input: CreateStoreInput): Promise<Store>;
  get(merchantId: string, storeId: string): Promise<Store>;
  close(merchantId: string, storeId: string): Promise<Store>;
  reopen(merchantId: string, storeId: string): Promise<Store>;
  updateConfig(merchantId: string, storeId: string, config: StoreConfig): Promise<Store>;
  updateBusinessHours(merchantId: string, storeId: string, hours: BusinessHour[]): Promise<Store>;
  addClosure(merchantId: string, storeId: string, input: { type: AvailabilityType; startTime: string; endTime?: string; reason?: string }): Promise<StoreAvailability>;
  cancelClosure(merchantId: string, storeId: string, availabilityId: string): Promise<void>;
}

export interface ProductPort {
  create(merchantId: string, storeId: string, input: CreateProductInput): Promise<Product>;
  get(merchantId: string, storeId: string, productId: string): Promise<Product>;
  /** Full replace (stores-service update-product); 409 = stale version or SKU code used in the store. */
  update(merchantId: string, storeId: string, productId: string, input: UpdateProductInput): Promise<Product>;
  /** Newest first. `notInCollectionId` leaves out the products already in that collection of the store. */
  list(merchantId: string, storeId: string, page: number, size: number, options?: { notInCollectionId?: string }): Promise<Page<ProductSummary>>;
}

/** Seller Centre Excel import (BR-CAT-16/17). */
export interface ProductImportPort {
  /**
   * Uploads the file to the store's import folder, then imports it. Never imports when the upload failed. Rejects with
   * an AppError whose message is written for the seller (4xx text from the services, upload failures).
   */
  importFile(merchantId: string, storeId: string, file: File): Promise<ImportResult>;
}

export interface CollectionPort {
  list(merchantId: string, storeId: string): Promise<Collection[]>;
  get(merchantId: string, storeId: string, collectionId: string): Promise<Collection>;
  /** Products in the collection, A→Z by name. */
  products(merchantId: string, storeId: string, collectionId: string, page: number, size: number): Promise<Page<ProductSummary>>;
  create(merchantId: string, storeId: string, input: { name: string; description?: string }): Promise<Collection>;
  addProducts(merchantId: string, storeId: string, collectionId: string, productIds: string[]): Promise<Collection>;
  removeProducts(merchantId: string, storeId: string, collectionId: string, productIds: string[]): Promise<Collection>;
}

/** A store's stock for the merchant's members. Rejects with 404 when the user may not act for the store. */
export interface InventoryPort {
  /** One per SKU; empty when the product has none. */
  byProduct(merchantId: string, storeId: string, productId: string): Promise<Inventory[]>;
  /** Newest first. */
  movements(merchantId: string, storeId: string, inventoryId: string, after?: string): Promise<KeysetPage<StockMovement>>;
  /** Counts once per `key`, a UUID; `domain/stockAdjustment.ts` says when a new one may be taken. */
  adjust(merchantId: string, storeId: string, inventoryId: string, change: StockChange, key: string): Promise<Inventory>;
}

export interface RememberedStore {
  id: string;
  merchantId: string;
  code: string;
  name: string;
}

export interface WorkspaceState {
  stores: RememberedStore[];
  closures: Record<string, StoreAvailability[]>;
}

/**
 * What the Seller Centre remembers in this browser: closures (no list API yet) and, for the demo storefront only, the
 * stores opened here.
 */
export interface SellerWorkspacePort extends Observable<WorkspaceState> {
  rememberStore(s: RememberedStore): void;
  rememberClosure(a: StoreAvailability): void;
}

/** Everything the app needs, wired in app/services.ts. */
export interface Services {
  catalog: CatalogPort;
  categories: CategoryPort;
  cart: CartPort;
  orders: OrderPort;
  customerOrders: CustomerOrderPort;
  checkout: CheckoutPort;
  profile: ProfilePort;
  auth: AuthPort;
  memberships: MembershipPort;
  members: MemberPort;
  invitations: InvitationPort;
  /** The store's side; `orders` is the shopper's. */
  storeOrders: StoreOrderPort;
  merchants: MerchantPort;
  stores: StorePort;
  products: ProductPort;
  productImport: ProductImportPort;
  collections: CollectionPort;
  inventory: InventoryPort;
  workspace: SellerWorkspacePort;
  flags: FeatureFlags;
}

/** Runtime switches read from config (app/config.ts). */
export interface FeatureFlags {
  /** Demo deployment: the storefront also lists same-browser Seller Centre stores. */
  demo: boolean;
  /** The real checkout and orders instead of the demo ones, and the note of an item, which a demo order would not carry to a shop. */
  realCheckout: boolean;
}
