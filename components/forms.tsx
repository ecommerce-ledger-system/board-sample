"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import {
  addHistory,
  addMember,
  addOrder,
  chargeMemberDeposit,
  loadMemberDeposit,
  recordAdjustment,
  reverseLedgerTransaction,
} from "@/app/actions";
import { ADJUSTMENT_TYPES } from "@/lib/ledger-labels";
import { feeOf, nextStatuses, PAY_METHOD_LABEL, STATUS_LABEL } from "@/lib/order-rules";
import type { ActionState, Member, Order, OrderStatus, PayMethod } from "@/lib/types";
import { nextMonth, won } from "./format";
import { StatusBadge } from "./StatusBadge";

const INITIAL: ActionState = { ok: false, message: null, seq: 0 };

/** 성공하면 onDone 을 부른다 (모달 닫기). */
function useFormAction(
  action: (prev: ActionState, form: FormData) => Promise<ActionState>,
  onDone: (message: string) => void,
) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const handled = useRef(0); // 같은 결과(seq)로 onDone 을 두 번 부르지 않는다
  useEffect(() => {
    if (state.ok && state.message && handled.current !== state.seq) {
      handled.current = state.seq;
      onDone(state.message);
    }
  }, [state, onDone]);
  return { state, formAction, pending };
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-bold">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs font-semibold text-nb-ink/70">{hint}</p>}
    </div>
  );
}

function Submit({ pending, color, children }: { pending: boolean; color: string; children: React.ReactNode }) {
  return (
    <button type="submit" disabled={pending} className={`nb-press mt-2 w-full px-4 py-2.5 font-display text-lg ${color}`}>
      {pending ? "처리 중…" : children}
    </button>
  );
}

function ErrorMessage({ state }: { state: ActionState }) {
  if (state.ok || !state.message) return null;
  return (
    <p role="alert" className="border-[3px] border-nb-ink bg-nb-red px-3 py-2 text-sm font-bold">
      {state.message}
    </p>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="border-[3px] border-dashed border-nb-ink bg-nb-bg p-4 text-sm font-semibold">{children}</p>;
}

// ── member ─────────────────────────────────────────────

export function MemberForm({ onDone }: { onDone: (message: string) => void }) {
  const { state, formAction, pending } = useFormAction(addMember, onDone);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <Field label="이메일" htmlFor="m-email">
        <input id="m-email" name="email" type="email" required data-autofocus className="nb-field" placeholder="user@example.com" />
      </Field>
      <ErrorMessage state={state} />
      <Submit pending={pending} color="bg-nb-yellow">
        회원 가입
      </Submit>
    </form>
  );
}

// ── orders ─────────────────────────────────────────────

export function OrderForm({ members, onDone }: { members: Member[]; onDone: (message: string) => void }) {
  const { state, formAction, pending } = useFormAction(addOrder, onDone);
  const [buyerId, setBuyerId] = useState<number>(members[0]?.id ?? 0);
  const sellers = members.filter((m) => m.id !== buyerId);
  const [sellerId, setSellerId] = useState<number>(sellers[0]?.id ?? 0);
  const [total, setTotal] = useState("10000");
  const [deposit, setDeposit] = useState("0");
  // 수수료 = (예치금 + 결제 금액)의 10%, amount = 예치금 + 결제 금액 - 수수료
  const won0 = (value: string) => (value.trim() === "" ? 0 : Number(value)); // 빈 칸은 0원
  const depositNumber = won0(deposit);
  const totalNumber = won0(total);
  const valid = [depositNumber, totalNumber].every((n) => Number.isSafeInteger(n) && n >= 0);
  const stored = depositNumber + totalNumber;
  const preview = valid && stored > 0 ? feeOf(stored) : null;

  // 구매자의 예치금 잔액 (ledger_balances). 구매자를 바꾸면 다시 불러온다. 다른 구매자의 값이면 불러오는 중으로 본다
  const [loaded, setLoaded] = useState<{ buyerId: number; balance: number | null } | null>(null);
  useEffect(() => {
    if (!buyerId) return;
    let alive = true;
    loadMemberDeposit(buyerId).then((r) => {
      if (alive) setLoaded({ buyerId, balance: r.ok ? (r.account?.balance ?? 0) : null });
    });
    return () => {
      alive = false;
    };
  }, [buyerId]);
  const balance = loaded?.buyerId === buyerId ? loaded.balance : undefined; // undefined: 불러오는 중, null: 실패
  const overBalance = typeof balance === "number" && depositNumber > balance;
  const depositHint =
    balance === undefined
      ? "예치금 잔액을 불러오는 중…"
      : balance === null
        ? "예치금 잔액을 불러오지 못했어요. 주문 생성 때 원장이 확인해요."
        : overBalance
          ? `예치금 잔액(${won(balance)})보다 많아요.`
          : `사용 가능 ${won(balance)}. 주문을 만들 때 이 금액만큼 예치금이 예약돼요.`;

  if (members.length < 2) return <Empty>주문하려면 회원이 2명 이상 필요합니다. member 칸에서 먼저 추가하세요.</Empty>;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="구매자" htmlFor="o-buyer">
          <select
            id="o-buyer"
            name="buyerId"
            data-autofocus
            className="nb-field"
            value={buyerId}
            onChange={(e) => {
              const id = Number(e.target.value);
              setBuyerId(id);
              if (id === sellerId) setSellerId(members.find((m) => m.id !== id)?.id ?? 0);
            }}
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                #{m.id} {m.email}
              </option>
            ))}
          </select>
        </Field>
        <Field label="판매자" htmlFor="o-seller">
          <select id="o-seller" name="sellerId" className="nb-field" value={sellerId} onChange={(e) => setSellerId(Number(e.target.value))}>
            {sellers.map((m) => (
              <option key={m.id} value={m.id}>
                #{m.id} {m.email}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="예치금 사용 (원)"
        htmlFor="o-deposit"
        hint={<span className={overBalance ? "font-bold text-nb-ink underline decoration-nb-red decoration-[3px]" : undefined}>{depositHint}</span>}
      >
        <input
          id="o-deposit"
          name="depositAmount"
          type="number"
          min={0}
          max={typeof balance === "number" ? balance : undefined}
          step={1}
          aria-invalid={overBalance || undefined}
          value={deposit}
          onChange={(e) => setDeposit(e.target.value)}
          className="nb-field font-mono"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="결제수단" htmlFor="o-pay">
          <select id="o-pay" name="payMethod" className="nb-field" defaultValue="CARD">
            {(Object.keys(PAY_METHOD_LABEL) as PayMethod[]).map((p) => (
              <option key={p} value={p}>
                {PAY_METHOD_LABEL[p]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="결제 금액 (원)" htmlFor="o-total">
          <input
            id="o-total"
            name="totalAmount"
            type="number"
            min={0}
            step={1}
            required
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            className="nb-field font-mono"
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 border-[3px] border-nb-ink bg-nb-bg text-sm font-bold" aria-live="polite">
        <div className="border-r-[3px] border-nb-ink px-3 py-2">
          수수료 10%
          <p className="font-mono text-base">{preview ? won(preview.fee) : "-"}</p>
        </div>
        <div className="px-3 py-2">
          판매자 정산금
          <p className="font-mono text-base">{preview ? won(preview.amount) : "-"}</p>
        </div>
      </div>
      <ErrorMessage state={state} />
      <Submit pending={pending} color="bg-nb-pink">
        주문 생성
      </Submit>
    </form>
  );
}

/**
 * 회원 예치금 충전 (회원 상세 모달용). requestId 는 원장의 중복 방지 키:
 * 같은 제출을 다시 보내도 한 번만 기록되고, 성공하면 다음 충전을 위해 새로 만든다.
 */
export function DepositChargeForm({ memberId, onDone }: { memberId: number; onDone: (message: string) => void }) {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const handleDone = (message: string) => {
    setRequestId(crypto.randomUUID());
    onDone(message);
  };
  const { state, formAction, pending } = useFormAction(chargeMemberDeposit, handleDone);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="memberId" value={memberId} />
      <input type="hidden" name="requestId" value={requestId} />
      <Field label="충전 금액 (원)" htmlFor="d-amount" hint="보통예금으로 입금된 돈을 회원 예치금으로 넣어요.">
        <input id="d-amount" name="amount" type="number" min={1} step={1} required defaultValue={10000} className="nb-field font-mono" />
      </Field>
      <ErrorMessage state={state} />
      <Submit pending={pending} color="bg-nb-lime">
        예치금 충전
      </Submit>
    </form>
  );
}

/**
 * 결산 정리 분개 (결산 정리 분개 모달). 종류가 차변·대변 계정을 정한다 (backend ADJUSTING_ENTRY).
 * requestId 는 원장의 중복 방지 키: 같은 제출을 다시 보내도 한 번만 기록되고, 성공하면 새로 만든다.
 */
export function AdjustmentForm({
  months,
  current,
  defaultMonth,
  onDone,
}: {
  /** 고를 수 있는 열린 달 (최신부터) */
  months: string[];
  /** 이번 달 (한국 시간) */
  current: string;
  defaultMonth: string;
  onDone: (message: string) => void;
}) {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [period, setPeriod] = useState(defaultMonth);
  const [type, setType] = useState<string>(ADJUSTMENT_TYPES[0].value);
  const selected = ADJUSTMENT_TYPES.find((t) => t.value === type) ?? ADJUSTMENT_TYPES[0];
  // 종류를 바꾸면 그 종류의 기본값으로 돌아간다 (미수수익·미지급비용은 켬)
  const [autoReverse, setAutoReverse] = useState<boolean>(selected.autoReverse);
  const handleDone = (message: string) => {
    setRequestId(crypto.randomUUID());
    onDone(message);
  };
  const { state, formAction, pending } = useFormAction(recordAdjustment, handleDone);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="requestId" value={requestId} />
      <Field
        label="결산할 달"
        htmlFor="a-period"
        hint={
          period === current
            ? "이번 달이라 지금 시각으로 기록해요."
            : `${period} 말일 23:59:59(한국 시간)로 기록해 그 달 결산에 들어가요.`
        }
      >
        <select id="a-period" name="period" className="nb-field w-auto font-mono" value={period} onChange={(e) => setPeriod(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
              {m === current ? " · 이번 달" : ""}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="종류" htmlFor="a-type" hint={`${selected.hint}. 차변 ${selected.debit} / 대변 ${selected.credit}`}>
          <select
            id="a-type"
            name="adjustmentType"
            className="nb-field"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setAutoReverse(ADJUSTMENT_TYPES.find((t) => t.value === e.target.value)?.autoReverse ?? false);
            }}
          >
            {ADJUSTMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="금액 (원)" htmlFor="a-amount">
          <input id="a-amount" name="amount" type="number" min={1} step={1} required className="nb-field font-mono" />
        </Field>
      </div>
      <Field label="메모 (선택)" htmlFor="a-memo">
        <input id="a-memo" name="memo" type="text" maxLength={200} placeholder="예: 12월 PG 수수료 미지급분" className="nb-field" />
      </Field>
      <label className="flex items-start gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          name="autoReverse"
          checked={autoReverse}
          onChange={(e) => setAutoReverse(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-nb-ink"
        />
        <span>
          다음 달 1일 00:00(한국 시간)에 자동 역분개{period ? ` (${nextMonth(period)}-01)` : ""}
          <span className="block text-xs text-nb-ink/70">
            다음 달 실제 입금·지급을 평소대로 기록해도 이중으로 잡히지 않게 해요. 주로 미수수익·미지급비용에 써요.
          </span>
        </span>
      </label>
      <ErrorMessage state={state} />
      <Submit pending={pending} color="bg-nb-yellow">
        정리 분개 기록
      </Submit>
    </form>
  );
}

/**
 * 역분개 (거래 상세 모달용). 차변·대변을 바꾼 같은 금액의 REVERSAL 을 기록한다.
 * 기준 시각은 한국 시간으로 입력하고, 비우면 지금이다. 마감된 기간이면 엔진이 409 로 거절한다.
 */
export function ReverseForm({ transactionId, onDone }: { transactionId: number; onDone: (message: string) => void }) {
  const { state, formAction, pending } = useFormAction(reverseLedgerTransaction, onDone);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="transactionId" value={transactionId} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="기준 시각 (한국 시간, 선택)" htmlFor="r-at" hint="비우면 지금. 마감된 달은 안 돼요.">
          <input id="r-at" name="effectiveAt" type="datetime-local" className="nb-field font-mono" />
        </Field>
        <Field label="메모 (선택)" htmlFor="r-memo">
          <input id="r-memo" name="memo" type="text" maxLength={200} placeholder="예: 중복 충전 취소" className="nb-field" />
        </Field>
      </div>
      <ErrorMessage state={state} />
      <Submit pending={pending} color="bg-nb-orange">
        역분개
      </Submit>
    </form>
  );
}

/** 목록 한 줄에서 바로 역분개 (기준 시각은 지금). 누르면 한 번 더 묻는다 */
export function ReverseButton({ transactionId, onDone }: { transactionId: number; onDone: (message: string) => void }) {
  const { state, formAction, pending } = useFormAction(reverseLedgerTransaction, onDone);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm(`거래 #${transactionId} 를 지금 시각으로 역분개할까요? 한 거래는 한 번만 역분개돼요.`)) e.preventDefault();
      }}
      className="flex flex-col items-end gap-1"
    >
      <input type="hidden" name="transactionId" value={transactionId} />
      <button type="submit" disabled={pending} className="nb-press bg-nb-orange px-2 py-0.5 text-xs font-bold whitespace-nowrap">
        {pending ? "처리 중…" : "역분개"}
      </button>
      {!state.ok && state.message && (
        <span role="alert" className="max-w-48 text-right text-xs font-bold text-nb-ink">
          {state.message}
        </span>
      )}
    </form>
  );
}

// ── order_histories (= 주문 상태 변경) ────────────────────

/**
 * 주문 상태 변경 폼 (변경 이력이 한 줄 추가된다). 고른 전이의 주체(구매자/판매자)를 X-Member-Id 로 보낸다.
 * fixedOrderNo 를 주면 그 주문만 바꾸는 모드 (주문 상세 모달용): 주문 선택칸과 사유를 숨긴다.
 */
export function HistoryForm({
  orders,
  emailOf,
  onDone,
  fixedOrderNo,
}: {
  orders: Order[];
  emailOf: (id: number) => string;
  onDone: (message: string) => void;
  fixedOrderNo?: number;
}) {
  const { state, formAction, pending } = useFormAction(addHistory, onDone);
  const open = useMemo(() => orders.filter((o) => nextStatuses(o.status).length > 0), [orders]);
  const [orderNo, setOrderNo] = useState<number>(fixedOrderNo ?? open[0]?.no ?? 0);
  const order = open.find((o) => o.no === orderNo);
  const options = order ? nextStatuses(order.status) : [];
  const [to, setTo] = useState<OrderStatus | undefined>(options[0]?.to);
  const choice = options.find((o) => o.to === to) ?? options[0];
  const actorId = order && choice ? (choice.actor === "BUYER" ? order.buyerId : order.sellerId) : 0;

  if (fixedOrderNo !== undefined && !order) {
    const final = orders.find((o) => o.no === fixedOrderNo);
    return <Empty>{final ? `${STATUS_LABEL[final.status]} 은(는) 최종 상태라 더 바꿀 수 없어요.` : "주문을 찾을 수 없어요."}</Empty>;
  }
  if (open.length === 0) return <Empty>상태를 바꿀 수 있는 주문이 없습니다. orders 칸에서 먼저 주문을 추가하세요.</Empty>;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="actorId" value={actorId || ""} />
      {fixedOrderNo !== undefined ? (
        <input type="hidden" name="orderNo" value={fixedOrderNo} />
      ) : (
        <Field label="주문" htmlFor="h-order">
          <select
            id="h-order"
            name="orderNo"
            data-autofocus
            className="nb-field"
            value={orderNo}
            onChange={(e) => {
              const no = Number(e.target.value);
              setOrderNo(no);
              const next = open.find((o) => o.no === no);
              setTo(next ? nextStatuses(next.status)[0]?.to : undefined);
            }}
          >
            {open.map((o) => (
              <option key={o.no} value={o.no}>
                #{o.no} · {STATUS_LABEL[o.status]} · {won(o.totalAmount)}
              </option>
            ))}
          </select>
        </Field>
      )}

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-bold">
          바꿀 상태 {order && <span className="font-normal">(현재 <StatusBadge status={order.status} />)</span>}
        </legend>
        <div className="flex flex-wrap gap-2">
          {options.map((o) => (
            <label
              key={o.to}
              className={`nb-press cursor-pointer px-3 py-1.5 text-sm font-bold has-[:checked]:bg-nb-blue ${choice?.to === o.to ? "bg-nb-blue" : "bg-nb-paper"}`}
            >
              <input
                type="radio"
                name="status"
                value={o.to}
                checked={choice?.to === o.to}
                onChange={() => setTo(o.to)}
                className="sr-only"
              />
              {STATUS_LABEL[o.to]}
            </label>
          ))}
        </div>
      </fieldset>

      {choice && order && (
        <p className="border-[3px] border-nb-ink bg-nb-paper px-3 py-2 text-xs font-semibold">
          {STATUS_LABEL[choice.to]} 은(는) {choice.actor === "BUYER" ? "구매자" : "판매자"}가 바꿉니다 ·{" "}
          <span className="font-mono">
            #{actorId} {emailOf(actorId)}
          </span>
        </p>
      )}

      {fixedOrderNo === undefined && (
        <Field label="사유 (선택)" htmlFor="h-reason">
          <input id="h-reason" name="reason" maxLength={255} className="nb-field" placeholder="예: 카드 결제 완료" />
        </Field>
      )}
      <ErrorMessage state={state} />
      <Submit pending={pending} color="bg-nb-blue">
        상태 변경 (이력 추가)
      </Submit>
    </form>
  );
}
