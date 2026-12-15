import { amountOf, eventLabel } from "@/lib/ledger-labels";
import { PAY_METHOD_LABEL } from "@/lib/order-rules";
import type { LedgerEntry, LedgerTransaction, Member, Order, OrderHistory } from "@/lib/types";
import { DirectionBadge } from "./DirectionBadge";
import { kstShortTime, kstTime, won } from "./format";
import { StatusBadge } from "./StatusBadge";

function Card({
  children,
  accent,
  label,
  onOpen,
}: {
  children: React.ReactNode;
  accent: string;
  label: string;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        aria-label={`${label} 상세 보기`}
        className="nb-press relative block w-full cursor-pointer bg-nb-paper p-3 text-left focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-nb-ink"
      >
        <span aria-hidden className={`absolute top-0 left-0 h-full w-1.5 border-r-2 border-nb-ink ${accent}`} />
        <div className="pl-3">{children}</div>
      </button>
    </li>
  );
}

function Id({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-sm font-bold">{children}</span>;
}

export function MemberCard({ member, onOpen }: { member: Member; onOpen: () => void }) {
  return (
    <Card accent="bg-nb-yellow" label={`회원 #${member.id}`} onOpen={onOpen}>
      <div className="flex items-center justify-between gap-2">
        <Id>#{member.id}</Id>
      </div>
      <p className="mt-1 truncate font-bold" title={member.email}>
        {member.email}
      </p>
      <p className="mt-1 font-mono text-xs text-nb-ink/60" title={kstTime(member.createdAt)}>
        가입 {kstShortTime(member.createdAt)}
      </p>
    </Card>
  );
}

export function OrderCard({
  order,
  emailOf,
  onOpen,
}: {
  order: Order;
  emailOf: (id: number) => string;
  onOpen: () => void;
}) {
  return (
    <Card accent="bg-nb-pink" label={`주문 #${order.no}`} onOpen={onOpen}>
      <div className="flex items-center justify-between gap-2">
        <Id>#{order.no}</Id>
        <StatusBadge status={order.status} />
      </div>
      <p
        className="mt-1 truncate text-sm font-semibold"
        title={`${emailOf(order.buyerId)} → ${emailOf(order.sellerId)}`}
      >
        {emailOf(order.buyerId)} <span aria-label="에서">→</span> {emailOf(order.sellerId)}
      </p>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div>
          <p className="font-display text-xl leading-none">{won(order.totalAmount)}</p>
          <p className="mt-1 font-mono text-xs text-nb-ink/70">
            정산 {won(order.amount)} · 수수료 {won(order.fee)}
          </p>
        </div>
        <span className="shrink-0 border-2 border-nb-ink bg-nb-bg px-1.5 text-[11px] font-bold whitespace-nowrap">
          {PAY_METHOD_LABEL[order.payMethod]}
        </span>
      </div>
    </Card>
  );
}

export function HistoryCard({
  history,
  emailOf,
  onOpen,
}: {
  history: OrderHistory;
  emailOf: (id: number) => string;
  onOpen: () => void;
}) {
  return (
    <Card accent="bg-nb-blue" label={`주문 #${history.orderNo} 이력 #${history.id}`} onOpen={onOpen}>
      <div className="flex items-center justify-between gap-2">
        <Id>주문 #{history.orderNo}</Id>
        <span className="font-mono text-xs text-nb-ink/60" title={kstTime(history.createdAt)}>
          {kstShortTime(history.createdAt)}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {history.fromStatus ? (
          <StatusBadge status={history.fromStatus} />
        ) : (
          <span className="border-2 border-dashed border-nb-ink px-1.5 py-0.5 text-xs font-bold">NEW</span>
        )}
        <span aria-label="에서" className="font-bold">
          →
        </span>
        <StatusBadge status={history.toStatus} />
      </div>
      <p className="mt-2 truncate text-sm font-semibold">by {emailOf(history.changedBy)}</p>
      {history.reason && <p className="mt-1 truncate text-sm text-nb-ink/70">“{history.reason}”</p>}
    </Card>
  );
}

export function TransactionCard({ tx, onOpen }: { tx: LedgerTransaction; onOpen: () => void }) {
  return (
    <Card accent="bg-nb-violet" label={`원장 거래 #${tx.transactionId}`} onOpen={onOpen}>
      <div className="flex items-center justify-between gap-2">
        <Id>#{tx.transactionId}</Id>
        <span className="font-mono text-xs text-nb-ink/60" title={kstTime(tx.effectiveAt)}>
          {kstShortTime(tx.effectiveAt)}
        </span>
      </div>
      <p className="mt-1 truncate font-bold" title={tx.eventType}>
        {eventLabel(tx.eventType)}
        {tx.reversalOf !== null && <span className="ml-1 font-mono text-xs font-semibold">↩ #{tx.reversalOf}</span>}
      </p>
      <p className="mt-1 truncate font-mono text-xs text-nb-ink/70" title={`${tx.referenceId} · ${tx.eventId}`}>
        {tx.referenceId} · {tx.eventId}
      </p>
      <div className="mt-2 flex items-end justify-between gap-2">
        <p className="font-display text-xl leading-none">{won(amountOf(tx))}</p>
        <span className="shrink-0 border-2 border-nb-ink bg-nb-bg px-1.5 text-[11px] font-bold whitespace-nowrap">
          분개 {tx.entries.length}
        </span>
      </div>
    </Card>
  );
}

export function EntryCard({ entry, onOpen }: { entry: LedgerEntry; onOpen: () => void }) {
  return (
    <Card accent="bg-nb-orange" label={`분개 #${entry.entryId}`} onOpen={onOpen}>
      <div className="flex items-center justify-between gap-2">
        <Id>#{entry.entryId}</Id>
        <span className="font-mono text-xs text-nb-ink/60">거래 #{entry.transactionId}</span>
      </div>
      <p className="mt-1 truncate font-bold" title={entry.accountName}>
        {entry.accountName}
      </p>
      <div className="mt-2 flex items-end justify-between gap-2">
        <p className="font-display text-xl leading-none">{won(entry.amount)}</p>
        <DirectionBadge direction={entry.direction} />
      </div>
    </Card>
  );
}
