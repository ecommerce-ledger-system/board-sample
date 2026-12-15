import type { Direction, LedgerTransaction } from "./types";

export const EVENT_TYPE_LABEL: Record<string, string> = {
  CREDIT_CARD_PAYMENT_COMPLETED: "카드 결제완료",
  BANK_TRANSFER_PAYMENT_COMPLETED: "계좌이체 결제완료",
  MOBILE_PAYMENT_COMPLETED: "휴대폰 결제완료",
  CREDIT_CARD_PAYMENT_CANCELLED: "카드 결제취소",
  BANK_TRANSFER_PAYMENT_CANCELLED: "계좌이체 결제취소",
  MOBILE_PAYMENT_CANCELLED: "휴대폰 결제취소",
  PURCHASE_CONFIRMED: "구매확정",
  DEPOSIT_CHARGED: "예치금 충전",
  DEPOSIT_RESERVED: "예치금 예약",
  DEPOSIT_PAYMENT_COMPLETED: "예치금 결제",
  DEPOSIT_RESERVATION_RELEASED: "예치금 예약 해제",
  DEPOSIT_PAYMENT_CANCELLED: "예치금 환불",
  ADJUSTING_ENTRY: "결산 정리",
  CREDIT_CARD_SETTLEMENT_RECEIVED: "카드 정산 입금",
  BANK_TRANSFER_SETTLEMENT_RECEIVED: "계좌이체 정산 입금",
  MOBILE_SETTLEMENT_RECEIVED: "휴대폰 정산 입금",
  CREDIT_CARD_SETTLEMENT_CANCELLED: "카드 정산 회수",
  MOBILE_SETTLEMENT_CANCELLED: "휴대폰 정산 회수",
  CLOSING_ENTRY: "기간 마감",
  REVERSAL: "역분개",
};

/** API 로 기록해서 역분개할 수 있는 이벤트 (주문 거래·PG 정산 입금·마감 분개·역분개는 안 된다) */
export const REVERSIBLE_EVENTS = new Set(["DEPOSIT_CHARGED", "ADJUSTING_ENTRY"]);

/** 결산 정리 분개 종류 (backend AdjustmentType 과 같은 계정) */
export const ADJUSTMENT_TYPES = [
  // autoReverse: 자동 역분개를 기본으로 켜는 종류 (다음 달 실제 입금·지급을 평소대로 기록해도 이중으로 잡히지 않게)
  { value: "ACCRUED_REVENUE", label: "미수수익 계상", debit: "미수수익", credit: "판매수수료 수익", hint: "발생했지만 아직 못 받은 수익", autoReverse: true },
  { value: "ACCRUED_EXPENSE", label: "미지급비용 계상", debit: "지급수수료", credit: "미지급비용", hint: "발생했지만 아직 안 낸 비용", autoReverse: true },
  { value: "PREPAID_EXPENSE", label: "선급비용 정리", debit: "선급비용", credit: "지급수수료", hint: "낸 비용 중 다음 기간 몫", autoReverse: false },
  { value: "UNEARNED_REVENUE", label: "선수수익 정리", debit: "판매수수료 수익", credit: "선수수익", hint: "받은 수익 중 다음 기간 몫", autoReverse: false },
  { value: "BAD_DEBT_ALLOWANCE", label: "대손충당금 설정", debit: "대손상각비", credit: "대손충당금", hint: "미수금 중 못 받을 것으로 보는 금액", autoReverse: false },
] as const;

/**
 * 정리 분개 종류 이름. 보드가 기록한 것은 referenceId(adjustment:{종류})로, 다른 곳(데모 데이터 등)에서 기록한 것은
 * 차변·대변 계정으로 찾는다.
 */
export function adjustmentLabel(tx: LedgerTransaction): string {
  const byReference = ADJUSTMENT_TYPES.find((t) => `adjustment:${t.value}` === tx.referenceId);
  if (byReference) return byReference.label;
  const debit = tx.entries.find((e) => e.direction === "DEBIT")?.accountName;
  const credit = tx.entries.find((e) => e.direction === "CREDIT")?.accountName;
  return ADJUSTMENT_TYPES.find((t) => t.debit === debit && t.credit === credit)?.label ?? "결산 정리";
}

export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  ASSET: "자산",
  LIABILITY: "부채",
  EQUITY: "자본",
  REVENUE: "수익",
  EXPENSE: "비용",
};

export const DIRECTION_LABEL: Record<Direction, string> = { DEBIT: "차변", CREDIT: "대변" };

export function eventLabel(eventType: string): string {
  return EVENT_TYPE_LABEL[eventType] ?? eventType;
}

/** 거래 금액 = 차변 합 (= 대변 합) */
export function amountOf(tx: LedgerTransaction): number {
  return tx.entries.filter((e) => e.direction === "DEBIT").reduce((sum, e) => sum + e.amount, 0);
}

/** "order:8" → 8, "order_history:19" → 19 (형식이 다르면 null) */
export function idOf(value: string, prefix: "order" | "order_history"): number | null {
  const m = new RegExp(`^${prefix}:(\\d+)$`).exec(value);
  return m ? Number(m[1]) : null;
}
