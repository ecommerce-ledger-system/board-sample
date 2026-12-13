import { STATUS_LABEL } from "@/lib/order-rules";
import type { OrderStatus } from "@/lib/types";

const COLOR: Record<OrderStatus, string> = {
  CREATED: "bg-nb-paper",
  PAID: "bg-nb-lime",
  PREPARING: "bg-nb-yellow",
  SHIPPING: "bg-nb-blue",
  DELIVERED: "bg-nb-violet",
  CONFIRMED: "bg-nb-ink text-nb-paper",
  CANCELLED: "bg-nb-red",
  RETURN_REQUESTED: "bg-nb-orange",
  RETURNED: "bg-nb-gray",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      title={status}
      className={`inline-flex items-center border-2 border-nb-ink px-1.5 py-0.5 text-xs font-bold whitespace-nowrap ${COLOR[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
