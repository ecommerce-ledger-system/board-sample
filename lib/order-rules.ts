import type { OrderStatus, PayMethod } from "./types";

// 엔진(lib/local/engine)과 같은 전이 규칙. 엔진이 최종 판단하고, 여기서는 선택지만 거른다.
export type Actor = "BUYER" | "SELLER";

export const TRANSITIONS: Partial<Record<OrderStatus, Partial<Record<OrderStatus, Actor>>>> = {
  CREATED: { PAID: "BUYER", CANCELLED: "BUYER" },
  PAID: { PREPARING: "SELLER", CANCELLED: "BUYER" },
  PREPARING: { SHIPPING: "SELLER", CANCELLED: "BUYER" },
  SHIPPING: { DELIVERED: "SELLER" },
  DELIVERED: { CONFIRMED: "BUYER", RETURN_REQUESTED: "BUYER" },
  RETURN_REQUESTED: { RETURNED: "SELLER" },
};

export function nextStatuses(from: OrderStatus): { to: OrderStatus; actor: Actor }[] {
  return Object.entries(TRANSITIONS[from] ?? {}).map(([to, actor]) => ({
    to: to as OrderStatus,
    actor: actor as Actor,
  }));
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  CREATED: "주문생성",
  PAID: "결제완료",
  PREPARING: "상품준비",
  SHIPPING: "배송중",
  DELIVERED: "배송완료",
  CONFIRMED: "구매확정",
  CANCELLED: "취소",
  RETURN_REQUESTED: "반품요청",
  RETURNED: "반품완료",
};

export const PAY_METHOD_LABEL: Record<PayMethod, string> = {
  CARD: "카드",
  BANK_TRANSFER: "계좌이체",
  MOBILE: "휴대폰",
};

/** 수수료 = 저장 금액(예치금 + 결제 금액)의 10%, 원 미만 버림 (엔진·backend FeePolicy 와 같음). 미리보기용. */
export function feeOf(total: number): { amount: number; fee: number } {
  const fee = Math.floor(total / 10);
  return { amount: total - fee, fee };
}
