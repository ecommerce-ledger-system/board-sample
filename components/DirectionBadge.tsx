import { DIRECTION_LABEL } from "@/lib/ledger-labels";
import type { Direction } from "@/lib/types";

export function DirectionBadge({ direction }: { direction: Direction }) {
  return (
    <span
      title={direction}
      className={`inline-flex items-center border-2 border-nb-ink px-1.5 py-0.5 text-xs font-bold whitespace-nowrap ${
        direction === "DEBIT" ? "bg-nb-lime" : "bg-nb-orange"
      }`}
    >
      {DIRECTION_LABEL[direction]} {direction}
    </span>
  );
}
