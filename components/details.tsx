"use client";

import { useEffect, useState } from "react";
import { loadAccountLedger, loadMemberDeposit, loadOrderTransactions } from "@/app/actions";
import { ACCOUNT_TYPE_LABEL, amountOf, eventLabel, idOf, REVERSIBLE_EVENTS } from "@/lib/ledger-labels";
import { PAY_METHOD_LABEL } from "@/lib/order-rules";
import type { AccountEntry, AccountLedger, LedgerAccount, LedgerEntry, LedgerTransaction, Member, Order, OrderHistory } from "@/lib/types";
import { DirectionBadge } from "./DirectionBadge";
import { kstShortTime, kstTime, won } from "./format";
import { DepositChargeForm, HistoryForm, ReverseForm } from "./forms";
import { StatusBadge } from "./StatusBadge";

// 카드 클릭 시 상세 모달 본문. 보드가 이미 받은 데이터(칸마다 최근 100건)로 그린다.
// 예외: 계정 모달의 잔액·계정별 원장, 주문·이력 모달의 원장 거래는 열 때 server action 으로 불러온다.
// 불러온 거래는 onLoaded 로 보드에 알려, 최근 100건 밖이어도 눌러서 열 수 있게 한다.

function Rows({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-[7.5rem_1fr] border-[3px] border-nb-ink text-sm">{children}</dl>;
}

function Row({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <>
      <dt className="border-b-2 border-nb-ink bg-nb-bg px-3 py-2 font-bold [&:nth-last-child(2)]:border-b-0">
        {label}
      </dt>
      <dd
        className={`min-w-0 border-b-2 border-l-[3px] border-nb-ink px-3 py-2 font-semibold break-all last:border-b-0 ${mono ? "font-mono" : ""}`}
      >
        {children}
      </dd>
    </>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-5 mb-2 text-sm font-bold">{children}</h3>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-[3px] border-dashed border-nb-ink/50 p-3 text-sm font-semibold text-nb-ink/60">{children}</p>
  );
}

/**
 * 한 주문의 원장 거래를 불러온다. 불러오기 전·실패하면 보드가 가진 거래로 대신한다.
 * refreshKey(주문 updatedAt 등)가 바뀌면 다시 불러온다.
 */
function useOrderTransactions(
  orderNo: number,
  boardTransactions: LedgerTransaction[],
  onLoaded: (txs: LedgerTransaction[]) => void,
  refreshKey: string,
): { transactions: LedgerTransaction[]; error: string | null } {
  const [loaded, setLoaded] = useState<{ key: string; txs: LedgerTransaction[] } | { key: string; error: string } | null>(null);
  const key = `${orderNo}:${refreshKey}`;
  useEffect(() => {
    let alive = true;
    loadOrderTransactions(orderNo).then((r) => {
      if (!alive) return;
      if (r.ok) {
        setLoaded({ key, txs: r.data });
        onLoaded(r.data);
      } else {
        setLoaded({ key, error: r.message });
      }
    });
    return () => {
      alive = false;
    };
  }, [orderNo, key, onLoaded]);
  if (loaded && "txs" in loaded) return { transactions: loaded.txs, error: null };
  return {
    transactions: boardTransactions.filter((t) => idOf(t.referenceId, "order") === orderNo),
    error: loaded && "error" in loaded ? loaded.error : null,
  };
}

function OrderLine({ order, onOpen }: { order: Order; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="nb-press flex w-full items-center gap-2 bg-nb-paper px-3 py-2 text-left text-sm"
      >
        <span className="font-mono font-bold">#{order.no}</span>
        <StatusBadge status={order.status} />
        <span className="ml-auto font-bold">{won(order.totalAmount)}</span>
      </button>
    </li>
  );
}

function OrderList({ orders, empty, onOpenOrder }: { orders: Order[]; empty: string; onOpenOrder: (no: number) => void }) {
  if (!orders.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="flex flex-col gap-2">
      {orders.map((o) => (
        <OrderLine key={o.no} order={o} onOpen={() => onOpenOrder(o.no)} />
      ))}
    </ul>
  );
}

function Timeline({
  histories,
  emailOf,
  onOpenHistory,
}: {
  histories: OrderHistory[];
  emailOf: (id: number) => string;
  onOpenHistory: (id: number) => void;
}) {
  return (
    <ol className="flex flex-col gap-2">
      {histories.map((h) => (
        <li key={h.id}>
          <button
            type="button"
            onClick={() => onOpenHistory(h.id)}
            aria-haspopup="dialog"
            aria-label={`이력 #${h.id} 상세 보기`}
            className="nb-press block w-full cursor-pointer bg-nb-paper px-3 py-2 text-left text-sm"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {h.fromStatus ? <StatusBadge status={h.fromStatus} /> : <span className="text-xs font-bold">NEW</span>}
              <span aria-label="에서">→</span>
              <StatusBadge status={h.toStatus} />
              <span className="ml-auto font-mono text-xs text-nb-ink/60">{kstTime(h.createdAt)}</span>
            </div>
            <p className="mt-1 font-semibold">
              by {emailOf(h.changedBy)}
              {h.reason && <span className="font-normal text-nb-ink/70"> · “{h.reason}”</span>}
            </p>
          </button>
        </li>
      ))}
    </ol>
  );
}

type DepositLoad =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "done"; account: LedgerAccount | null };

/** 회원 예치금 잔액 (ledger_balances). 계정이 있으면 눌러서 계정 모달로 간다 */
function MemberDeposit({ memberId, onOpenAccount }: { memberId: number; onOpenAccount: (id: number) => void }) {
  const [load, setLoad] = useState<DepositLoad>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    loadMemberDeposit(memberId).then((r) => {
      if (alive) setLoad(r.ok ? { state: "done", account: r.account } : { state: "error", message: r.message });
    });
    return () => {
      alive = false;
    };
  }, [memberId]);

  if (load.state === "loading") return <span className="text-nb-ink/60">불러오는 중…</span>;
  if (load.state === "error") return <span className="text-nb-ink/60">불러오지 못했어요. {load.message}</span>;
  if (load.account === null) {
    // 원장 기능 전에 가입한 회원: 처음 충전하거나 판매 대금이 들어올 때 만들어진다
    return (
      <span>
        <span className="font-mono">{won(0)}</span> <span className="text-xs text-nb-ink/60">(예치금 계정 없음)</span>
      </span>
    );
  }
  const account = load.account;
  return (
    <button
      type="button"
      onClick={() => onOpenAccount(account.accountId)}
      aria-label={`예치금 ${won(account.balance)}, 계정 상세 보기`}
      className="cursor-pointer text-left font-mono font-bold underline decoration-2 underline-offset-2"
    >
      {won(account.balance)}
    </button>
  );
}

export function MemberDetail({
  member,
  orders,
  ordersTotal,
  onOpenOrder,
  onOpenAccount,
}: {
  member: Member;
  /** null 이면 주문 API 를 부를 수 없는 상태라 주문 목록을 숨긴다 */
  orders: Order[] | null;
  /** 보드가 주문을 다 불러오지 못했으면(최근 100건) 전체 주문 수 */
  ordersTotal?: number;
  onOpenOrder: (no: number) => void;
  onOpenAccount: (id: number) => void;
}) {
  const bought = orders?.filter((o) => o.buyerId === member.id) ?? [];
  const sold = orders?.filter((o) => o.sellerId === member.id) ?? [];
  const [notice, setNotice] = useState<string | null>(null);
  const [depositVersion, setDepositVersion] = useState(0); // 충전하면 잔액을 다시 불러온다
  return (
    <div>
      <Rows>
        <Row label="id" mono>
          {member.id}
        </Row>
        <Row label="email">{member.email}</Row>
        <Row label="예치금">
          <MemberDeposit key={depositVersion} memberId={member.id} onOpenAccount={onOpenAccount} />
        </Row>
        <Row label="created_at" mono>
          {kstTime(member.createdAt)}
        </Row>
        <Row label="updated_at" mono>
          {kstTime(member.updatedAt)}
        </Row>
      </Rows>
      <section aria-labelledby="member-deposit-charge" className="mt-5 border-[3px] border-nb-ink bg-nb-bg p-4">
        <h3 id="member-deposit-charge" className="mb-3 text-sm font-bold">
          예치금 충전
        </h3>
        {notice && (
          <p role="status" className="mb-3 border-[3px] border-nb-ink bg-nb-lime px-3 py-2 text-sm font-bold">
            {notice}
          </p>
        )}
        <DepositChargeForm
          memberId={member.id}
          onDone={(message) => {
            setNotice(message);
            setDepositVersion((v) => v + 1);
          }}
        />
      </section>
      {orders && (
        <>
          <SectionTitle>구매한 주문 ({bought.length})</SectionTitle>
          <OrderList orders={bought} empty="구매한 주문이 없어요." onOpenOrder={onOpenOrder} />
          <SectionTitle>판매한 주문 ({sold.length})</SectionTitle>
          <OrderList orders={sold} empty="판매한 주문이 없어요." onOpenOrder={onOpenOrder} />
          {ordersTotal !== undefined && (
            <p className="mt-2 text-xs font-semibold text-nb-ink/60">
              주문은 보드가 불러온 최근 {orders.length}건 안에서만 보여요 (전체 {ordersTotal}건).
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function OrderDetail({
  order,
  histories,
  historiesTotal,
  emailOf,
  onStatusChanged,
  onOpenHistory,
  transactions,
  onLoadedTransactions,
  onOpenTransaction,
  onOpenEntry,
  onOpenAccount,
}: {
  order: Order;
  histories: OrderHistory[];
  /** 보드가 이력을 다 불러오지 못했으면(최근 100건) 전체 이력 수 */
  historiesTotal?: number;
  emailOf: (id: number) => string;
  onStatusChanged: (message: string) => void;
  onOpenHistory: (id: number) => void;
  transactions: LedgerTransaction[];
  onLoadedTransactions: (txs: LedgerTransaction[]) => void;
  onOpenTransaction: (id: number) => void;
  onOpenEntry: (id: number) => void;
  onOpenAccount: (id: number) => void;
}) {
  // reference_id 가 order:{이 주문 번호} 인 원장 거래들의 분개 전부 (주문 기준으로 따로 불러온다)
  const ledger = useOrderTransactions(order.no, transactions, onLoadedTransactions, order.updatedAt);
  const entries = ledger.transactions.flatMap((t) => t.entries).sort((a, b) => a.entryId - b.entryId);
  const timeline = histories.filter((h) => h.orderNo === order.no).sort((a, b) => a.id - b.id);
  // 토스트는 모달 배경 아래에 깔리므로 모달 안에도 결과를 보여준다
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div>
      <Rows>
        <Row label="no" mono>
          {order.no}
        </Row>
        <Row label="status">
          <StatusBadge status={order.status} /> <span className="font-mono text-xs">{order.status}</span>
        </Row>
        <Row label="buyer_id">
          <span className="font-mono">#{order.buyerId}</span> {emailOf(order.buyerId)}
        </Row>
        <Row label="seller_id">
          <span className="font-mono">#{order.sellerId}</span> {emailOf(order.sellerId)}
        </Row>
        <Row label="pay_method">
          {PAY_METHOD_LABEL[order.payMethod]} <span className="font-mono text-xs">{order.payMethod}</span>
        </Row>
        <Row label="예치금 사용" mono>
          {won(order.depositAmount)}
        </Row>
        <Row label="결제 금액" mono>
          {won(order.paymentAmount)}
        </Row>
        <Row label="저장 금액" mono>
          {won(order.totalAmount)}
        </Row>
        <Row label="fee (10%)" mono>
          {won(order.fee)}
        </Row>
        <Row label="판매자 정산금" mono>
          {won(order.amount)}
        </Row>
        <Row label="created_at" mono>
          {kstTime(order.createdAt)}
        </Row>
        <Row label="updated_at" mono>
          {kstTime(order.updatedAt)}
        </Row>
      </Rows>
      <section aria-labelledby="order-status-change" className="mt-5 border-[3px] border-nb-ink bg-nb-bg p-4">
        <h3 id="order-status-change" className="mb-3 text-sm font-bold">
          상태 변경
        </h3>
        {notice && (
          <p role="status" className="mb-3 border-[3px] border-nb-ink bg-nb-lime px-3 py-2 text-sm font-bold">
            {notice}
          </p>
        )}
        {/* 상태가 바뀌면 선택지는 새 상태 기준으로 다시 계산된다 (폼은 유지해서 결과 메시지를 받는다) */}
        <HistoryForm
          orders={[order]}
          fixedOrderNo={order.no}
          emailOf={emailOf}
          onDone={(message) => {
            setNotice(message);
            onStatusChanged(message);
          }}
        />
      </section>
      <SectionTitle>변경 이력 ({timeline.length})</SectionTitle>
      {timeline.length ? (
        <Timeline histories={timeline} emailOf={emailOf} onOpenHistory={onOpenHistory} />
      ) : (
        <Empty>보드에 불러온 이력이 없어요.</Empty>
      )}
      {historiesTotal !== undefined && (
        <p className="mt-2 text-xs font-semibold text-nb-ink/60">
          이력은 보드가 불러온 최근 {histories.length}건 안에서만 보여요 (전체 {historiesTotal}건). 오래된 주문은 앞쪽 이력이 빠질 수
          있어요.
        </p>
      )}
      <SectionTitle>분개 ({entries.length})</SectionTitle>
      {ledger.error && <p className="mb-2 text-xs font-semibold text-nb-ink/60">주문의 원장 거래를 불러오지 못해 보드에 있는 것만 보여요. {ledger.error}</p>}
      {entries.length ? (
        <EntriesTable
          entries={entries}
          onOpenEntry={onOpenEntry}
          onOpenTransaction={onOpenTransaction}
          onOpenAccount={onOpenAccount}
        />
      ) : (
        <Empty>분개가 없어요. 예치금을 쓰거나 결제완료·취소·구매확정하면 기록돼요.</Empty>
      )}
    </div>
  );
}

/** 분개 표 (차변·대변 열 + 합계). onOpenTransaction 을 주면 원장 거래 열을 붙인다. 계정을 누르면 계정 모달. */
function EntriesTable({
  entries,
  onOpenEntry,
  onOpenTransaction,
  onOpenAccount,
}: {
  entries: LedgerEntry[];
  onOpenEntry: (id: number) => void;
  onOpenTransaction?: (id: number) => void;
  onOpenAccount: (id: number) => void;
}) {
  const sum = (d: LedgerEntry["direction"]) =>
    entries.filter((e) => e.direction === d).reduce((total, e) => total + e.amount, 0);
  const debit = sum("DEBIT");
  const credit = sum("CREDIT");
  const link = "cursor-pointer text-left font-semibold underline decoration-2 underline-offset-2";
  return (
    <table className="w-full border-[3px] border-nb-ink text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
      <thead className="bg-nb-bg">
        <tr className="border-b-[3px] border-nb-ink text-left">
          <th scope="col" className="py-2">
            분개
          </th>
          {onOpenTransaction && (
            <th scope="col" className="py-2">
              원장 거래
            </th>
          )}
          <th scope="col" className="py-2">
            계정
          </th>
          <th scope="col" className="py-2 text-right">
            차변
          </th>
          <th scope="col" className="py-2 text-right">
            대변
          </th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.entryId} className="border-b-2 border-nb-ink">
            <td className="py-1.5">
              <button
                type="button"
                onClick={() => onOpenEntry(e.entryId)}
                aria-label={`분개 #${e.entryId} 상세 보기`}
                className={`${link} font-mono`}
              >
                #{e.entryId}
              </button>
            </td>
            {onOpenTransaction && (
              <td className="py-1.5">
                <button
                  type="button"
                  onClick={() => onOpenTransaction(e.transactionId)}
                  aria-label={`원장 거래 #${e.transactionId} 상세 보기`}
                  className={`${link} font-mono`}
                >
                  #{e.transactionId}
                </button>
              </td>
            )}
            <td className="py-1.5">
              <button
                type="button"
                onClick={() => onOpenAccount(e.accountId)}
                aria-label={`계정 ${e.accountName} 상세 보기`}
                className={link}
              >
                {e.accountName}
              </button>
            </td>
            <td className="py-1.5 text-right font-mono whitespace-nowrap">
              {e.direction === "DEBIT" ? won(e.amount) : ""}
            </td>
            <td className="py-1.5 text-right font-mono whitespace-nowrap">
              {e.direction === "CREDIT" ? won(e.amount) : ""}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot className="bg-nb-bg font-bold">
        <tr>
          <th scope="row" colSpan={onOpenTransaction ? 3 : 2} className="py-2 text-left">
            합계 {debit === credit ? "(균형)" : "(불균형)"}
          </th>
          <td className="py-2 text-right font-mono whitespace-nowrap">{won(debit)}</td>
          <td className="py-2 text-right font-mono whitespace-nowrap">{won(credit)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

function TransactionLine({ tx, onOpen }: { tx: LedgerTransaction; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="nb-press flex w-full items-center gap-2 bg-nb-paper px-3 py-2 text-left text-sm"
      >
        <span className="font-mono font-bold">#{tx.transactionId}</span>
        <span className="font-bold">{eventLabel(tx.eventType)}</span>
        <span className="ml-auto font-bold">{won(amountOf(tx))}</span>
      </button>
    </li>
  );
}

/** 주문이 아닌 거래의 근거 설명 */
function basisOf(tx: LedgerTransaction): string {
  if (tx.eventType === "REVERSAL") return `역분개: 원 거래 #${tx.reversalOf} 와 같은 대상 (${tx.referenceId})`;
  if (tx.eventType === "CLOSING_ENTRY") return `기간 마감: 손익을 이익잉여금으로 이월 (${tx.referenceId})`;
  if (tx.eventType === "ADJUSTING_ENTRY") return `결산 정리 분개 (${tx.referenceId})`;
  if (tx.eventType === "DEPOSIT_CHARGED") return `예치금 충전 (${tx.referenceId})`;
  return `${tx.referenceId} (주문이 아닌 거래)`;
}

export function TransactionDetail({
  tx,
  transactions,
  order,
  history,
  onOpenOrder,
  onOpenHistory,
  onOpenTransaction,
  onOpenEntry,
  onOpenAccount,
  onReversed,
}: {
  tx: LedgerTransaction;
  /** 보드가 불러온 거래 (역분개 관계를 찾는다) */
  transactions: LedgerTransaction[];
  order: Order | undefined;
  history: OrderHistory | undefined;
  onOpenOrder: (no: number) => void;
  onOpenHistory: (id: number) => void;
  onOpenTransaction: (id: number) => void;
  onOpenEntry: (id: number) => void;
  onOpenAccount: (id: number) => void;
  onReversed: (message: string) => void;
}) {
  // 이 거래를 되돌린 역분개 (보드가 불러온 최근 거래 안에서)
  const reversedBy = transactions.find((t) => t.reversalOf === tx.transactionId);
  const original = tx.reversalOf !== null ? transactions.find((t) => t.transactionId === tx.reversalOf) : undefined;
  const reversible = REVERSIBLE_EVENTS.has(tx.eventType) && !reversedBy;
  const txLink = (id: number, known: boolean) =>
    known ? (
      <button type="button" onClick={() => onOpenTransaction(id)} className="font-mono font-bold underline">
        #{id}
      </button>
    ) : (
      <span className="font-mono">#{id} (보드에 불러온 거래가 아님)</span>
    );
  return (
    <div>
      <Rows>
        <Row label="transaction_id" mono>
          {tx.transactionId}
        </Row>
        <Row label="event_type">
          {eventLabel(tx.eventType)} <span className="font-mono text-xs">{tx.eventType}</span>
        </Row>
        <Row label="event_id" mono>
          {tx.eventId}
        </Row>
        <Row label="reference_id" mono>
          {tx.referenceId}
        </Row>
        <Row label="effective_at" mono>
          {kstTime(tx.effectiveAt)}
        </Row>
        <Row label="recorded_at" mono>
          {kstTime(tx.recordedAt)}
        </Row>
        {tx.memo && <Row label="memo">{tx.memo}</Row>}
        {tx.reversalOf !== null && <Row label="reversal_of">{txLink(tx.reversalOf, original !== undefined)}</Row>}
        {reversedBy && (
          <Row label="역분개됨">
            {txLink(reversedBy.transactionId, true)}{" "}
            <span className="font-mono text-xs text-nb-ink/60">({kstTime(reversedBy.effectiveAt)})</span>
          </Row>
        )}
      </Rows>

      <SectionTitle>분개 ({tx.entries.length})</SectionTitle>
      <EntriesTable entries={tx.entries} onOpenEntry={onOpenEntry} onOpenAccount={onOpenAccount} />

      <SectionTitle>근거</SectionTitle>
      <ul className="flex flex-col gap-2">
        {order ? (
          <OrderLine order={order} onOpen={() => onOpenOrder(order.no)} />
        ) : (
          <li>
            <Empty>
              {idOf(tx.referenceId, "order") !== null
                ? `${tx.referenceId} 는 보드에 불러온 주문이 아니에요.`
                : basisOf(tx)}
            </Empty>
          </li>
        )}
        {history && (
          <li>
            <button
              type="button"
              onClick={() => onOpenHistory(history.id)}
              className="nb-press flex w-full items-center gap-2 bg-nb-paper px-3 py-2 text-left text-sm"
            >
              <span className="font-mono font-bold">이력 #{history.id}</span>
              {history.fromStatus && <StatusBadge status={history.fromStatus} />}
              <span aria-label="에서">→</span>
              <StatusBadge status={history.toStatus} />
              <span className="ml-auto font-mono text-xs text-nb-ink/60">{kstTime(history.createdAt)}</span>
            </button>
          </li>
        )}
      </ul>

      {reversible && (
        <>
          <SectionTitle>역분개</SectionTitle>
          <p className="mb-3 text-sm font-semibold text-nb-ink/70">
            원장 기록은 지우거나 고칠 수 없어요. 차변·대변을 바꾼 같은 금액의 거래를 기록해 되돌려요. 한 거래는 한 번만 역분개돼요.
          </p>
          <ReverseForm transactionId={tx.transactionId} onDone={onReversed} />
        </>
      )}
      {REVERSIBLE_EVENTS.has(tx.eventType) || tx.eventType === "REVERSAL" ? null : (
        <p className="mt-5 text-xs font-semibold text-nb-ink/60">
          {tx.eventType === "CLOSING_ENTRY"
            ? "마감 분개는 역분개할 수 없어요. 시산표 · 마감에서 마감을 취소하세요."
            : "주문 거래는 역분개할 수 없어요. 주문 상태를 바꾸면 원장이 자동으로 기록해요."}
        </p>
      )}
    </div>
  );
}

export function EntryDetail({
  entry,
  tx,
  onOpenTransaction,
  onOpenAccount,
}: {
  entry: LedgerEntry;
  tx: LedgerTransaction | undefined;
  onOpenTransaction: (id: number) => void;
  onOpenAccount: (id: number) => void;
}) {
  return (
    <div>
      <Rows>
        <Row label="entry_id" mono>
          {entry.entryId}
        </Row>
        <Row label="transaction_id" mono>
          #{entry.transactionId}
        </Row>
        <Row label="account">
          <button
            type="button"
            onClick={() => onOpenAccount(entry.accountId)}
            aria-label={`계정 ${entry.accountName} 상세 보기`}
            className="cursor-pointer text-left font-semibold underline decoration-2 underline-offset-2"
          >
            {entry.accountName}
          </button>
        </Row>
        <Row label="direction">
          <DirectionBadge direction={entry.direction} />
        </Row>
        <Row label="amount" mono>
          {won(entry.amount)}
        </Row>
        <Row label="created_at" mono>
          {kstTime(entry.createdAt)}
        </Row>
      </Rows>
      <SectionTitle>원장 거래</SectionTitle>
      {tx ? (
        <ul>
          <TransactionLine tx={tx} onOpen={() => onOpenTransaction(tx.transactionId)} />
        </ul>
      ) : (
        <Empty>원장 거래 #{entry.transactionId} 를 찾을 수 없어요.</Empty>
      )}
    </div>
  );
}

export function HistoryDetail({
  history,
  order,
  emailOf,
  onOpenOrder,
  transactions,
  onLoadedTransactions,
  onOpenTransaction,
}: {
  history: OrderHistory;
  order: Order | undefined;
  emailOf: (id: number) => string;
  onOpenOrder: (no: number) => void;
  transactions: LedgerTransaction[];
  onLoadedTransactions: (txs: LedgerTransaction[]) => void;
  onOpenTransaction: (id: number) => void;
}) {
  // event_id 가 order_history:{이 이력 id} 인 거래 (결제완료·취소·구매확정). 주문 기준으로 따로 불러온다
  const orderLedger = useOrderTransactions(history.orderNo, transactions, onLoadedTransactions, "");
  const ledger = orderLedger.transactions.filter((t) => idOf(t.eventId, "order_history") === history.id);
  return (
    <div>
      <Rows>
        <Row label="id" mono>
          {history.id}
        </Row>
        <Row label="order_no" mono>
          #{history.orderNo}
        </Row>
        <Row label="from_status">
          {history.fromStatus ? (
            <>
              <StatusBadge status={history.fromStatus} />{" "}
              <span className="font-mono text-xs">{history.fromStatus}</span>
            </>
          ) : (
            <span className="font-mono text-nb-ink/60">null (주문 생성)</span>
          )}
        </Row>
        <Row label="to_status">
          <StatusBadge status={history.toStatus} /> <span className="font-mono text-xs">{history.toStatus}</span>
        </Row>
        <Row label="changed_by">
          <span className="font-mono">#{history.changedBy}</span> {emailOf(history.changedBy)}
        </Row>
        <Row label="reason">{history.reason ?? <span className="text-nb-ink/60">없음</span>}</Row>
        <Row label="created_at" mono>
          {kstTime(history.createdAt)}
        </Row>
      </Rows>
      <SectionTitle>주문</SectionTitle>
      {order ? (
        <ul>
          <OrderLine order={order} onOpen={() => onOpenOrder(order.no)} />
        </ul>
      ) : (
        <Empty>주문 #{history.orderNo} 은 보드에 불러온 범위 밖이에요.</Empty>
      )}
      {ledger.length > 0 && (
        <>
          <SectionTitle>원장 ({ledger.length})</SectionTitle>
          <ul className="flex flex-col gap-2">
            {ledger.map((t) => (
              <TransactionLine key={t.transactionId} tx={t} onOpen={() => onOpenTransaction(t.transactionId)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

type AccountLoad = { state: "loading" } | { state: "error"; message: string } | { state: "done"; data: AccountLedger };

/**
 * 계정 모달: 계정 정보, 전기된 잔액(ledger_balances), 계정별 원장(최근 분개).
 * 잔액 열은 현재 잔액에서 최신 분개부터 거슬러 계산한 "그 분개 직후 잔액"이다.
 * 원장 거래·주문은 보드에 불러온 것만 누를 수 있다.
 */
export function AccountDetail({
  accountId,
  isKnownTransaction,
  isKnownOrder,
  onOpenTransaction,
  onOpenOrder,
}: {
  accountId: number;
  isKnownTransaction: (id: number) => boolean;
  isKnownOrder: (no: number) => boolean;
  onOpenTransaction: (id: number) => void;
  onOpenOrder: (no: number) => void;
}) {
  // 모달은 계정마다 key 로 새로 만들어지므로 마운트 때 한 번 불러오면 된다
  const [load, setLoad] = useState<AccountLoad>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    loadAccountLedger(accountId).then((r) => {
      if (alive) setLoad(r.ok ? { state: "done", data: r.data } : { state: "error", message: r.message });
    });
    return () => {
      alive = false;
    };
  }, [accountId]);

  if (load.state === "loading") return <p className="text-sm font-semibold">불러오는 중…</p>;
  if (load.state === "error") return <Empty>계정을 불러오지 못했어요. {load.message}</Empty>;

  const { account, entries } = load.data;
  const sign = (direction: string) => (direction === account.normalBalance ? 1 : -1);
  // 최신 분개부터: 첫 줄 직후 잔액 = 현재 잔액, 다음 줄은 앞 줄 분개를 되돌린 값
  const rows: (AccountEntry & { balanceAfter: number })[] = [];
  let after = account.balance;
  for (const e of entries.content) {
    rows.push({ ...e, balanceAfter: after });
    after -= sign(e.direction) * e.amount;
  }
  const link = "cursor-pointer text-left font-semibold underline decoration-2 underline-offset-2 font-mono";

  return (
    <div>
      <Rows>
        <Row label="계정">{account.accountName}</Row>
        <Row label="종류">
          {ACCOUNT_TYPE_LABEL[account.accountType] ?? account.accountType}{" "}
          <span className="font-mono text-xs">{account.accountType}</span>
        </Row>
        <Row label="정상 잔액">
          <DirectionBadge direction={account.normalBalance} />
        </Row>
        {account.ownerType === "MEMBER" && account.ownerId !== null && <Row label="회원">#{account.ownerId}</Row>}
        <Row label="차변 합계" mono>
          {won(account.debitTotal)}
        </Row>
        <Row label="대변 합계" mono>
          {won(account.creditTotal)}
        </Row>
        <Row label="잔액" mono>
          <span className="text-base font-bold">{won(account.balance)}</span>
        </Row>
        <Row label="마지막 전기" mono>
          {kstTime(account.updatedAt)}
        </Row>
      </Rows>

      <SectionTitle>
        계정별 원장 ({entries.totalElements > rows.length ? `최근 ${rows.length} / ${entries.totalElements}` : rows.length})
      </SectionTitle>
      {rows.length === 0 ? (
        <Empty>아직 전기된 분개가 없어요.</Empty>
      ) : (
        <table className="w-full border-[3px] border-nb-ink text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
          <thead className="bg-nb-bg">
            <tr className="border-b-[3px] border-nb-ink text-left">
              <th scope="col" className="py-2">
                일시
              </th>
              <th scope="col" className="py-2">
                원장 거래
              </th>
              <th scope="col" className="py-2">
                주문
              </th>
              <th scope="col" className="py-2 text-right">
                차변
              </th>
              <th scope="col" className="py-2 text-right">
                대변
              </th>
              <th scope="col" className="py-2 text-right">
                잔액
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => {
              const orderNo = idOf(e.referenceId, "order");
              return (
                <tr key={e.entryId} className="border-b-2 border-nb-ink">
                  <td className="py-1.5 font-mono text-xs whitespace-nowrap">{kstShortTime(e.effectiveAt)}</td>
                  <td className="py-1.5">
                    {isKnownTransaction(e.transactionId) ? (
                      <button
                        type="button"
                        onClick={() => onOpenTransaction(e.transactionId)}
                        aria-label={`원장 거래 #${e.transactionId} 상세 보기`}
                        className={link}
                      >
                        #{e.transactionId}
                      </button>
                    ) : (
                      <span className="font-mono">#{e.transactionId}</span>
                    )}{" "}
                    <span className="text-xs font-semibold">{eventLabel(e.eventType)}</span>
                  </td>
                  <td className="py-1.5">
                    {orderNo !== null && isKnownOrder(orderNo) ? (
                      <button
                        type="button"
                        onClick={() => onOpenOrder(orderNo)}
                        aria-label={`주문 #${orderNo} 상세 보기`}
                        className={link}
                      >
                        #{orderNo}
                      </button>
                    ) : (
                      <span className="font-mono">{orderNo !== null ? `#${orderNo}` : e.referenceId}</span>
                    )}
                  </td>
                  <td className="py-1.5 text-right font-mono whitespace-nowrap">
                    {e.direction === "DEBIT" ? won(e.amount) : ""}
                  </td>
                  <td className="py-1.5 text-right font-mono whitespace-nowrap">
                    {e.direction === "CREDIT" ? won(e.amount) : ""}
                  </td>
                  <td className="py-1.5 text-right font-mono font-bold whitespace-nowrap">{won(e.balanceAfter)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
