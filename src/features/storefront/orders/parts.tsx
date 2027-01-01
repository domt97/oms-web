import type { CustomerOrder } from '../../../domain/customerOrder';
import { formatMoney } from '../../../domain/money';

export const orderPath = (orderId: string) => `/orders/${encodeURIComponent(orderId)}`;

/** An old order has no delivery fee and so no total: then the items alone. */
export function OrderTotal({ order }: { order: CustomerOrder }) {
  return (
    <span>
      {order.total === undefined ? 'Items' : 'Total'} <span className="price">{formatMoney(order.total ?? order.itemsTotal, order.currency)}</span>
    </span>
  );
}
