// board 의 lib/backend.ts 와 같은 함수들. backend 를 부르는 대신 브라우저 안의 엔진(lib/local)으로 처리한다.
// 응답 모양과 오류 메시지·상태 코드는 backend 와 같다. 쓰기는 진짜 서버처럼 잠깐 기다렸다 끝난다.

import * as engine from "./local/engine";
import { read, write } from "./local/store";
import type { AccountLedger, BoardData, LedgerAccount, LedgerTransaction, Page } from "./types";

export { ApiError } from "./local/engine";

/** 보드 칸마다 최대 100건 (backend size 상한과 같다) */
const BOARD_SIZE = 100;
const LATENCY_MS = 120;

const wait = () => new Promise((resolve) => setTimeout(resolve, LATENCY_MS));

export function getBoardData(): BoardData {
  return read((db) => ({
    members: engine.listMembers(db, BOARD_SIZE),
    orders: engine.listOrders(db, BOARD_SIZE),
    histories: engine.listHistories(db, BOARD_SIZE),
    ledger: engine.listTransactions(db, BOARD_SIZE),
  }));
}

export async function joinMember(email: string) {
  await wait();
  return write((db, now) => ({ id: engine.joinMember(db, email, now).id }));
}

/** buyerId 가 구매자로 주문한다 (backend 의 X-Member-Id) */
export async function createOrder(
  buyerId: number,
  body: { sellerId: number; payMethod: string; totalAmount: number; depositAmount: number },
) {
  await wait();
  return write((db, now) => {
    const o = engine.createOrder(db, buyerId, body, now);
    return {
      orderNo: o.no,
      totalAmount: o.totalAmount,
      amount: o.amount,
      fee: o.fee,
      depositAmount: o.depositAmount,
      paymentAmount: o.paymentAmount,
    };
  });
}

/** actorId(구매자 또는 판매자)가 상태를 바꾼다. 누가 바꿀 수 있는지는 엔진이 판단한다 */
export async function changeOrderStatus(actorId: number, orderNo: number, status: string, reason: string | null) {
  await wait();
  return write((db, now) => {
    const o = engine.changeOrderStatus(db, actorId, orderNo, status, reason, now);
    return { orderNo: o.no, status: o.status as string };
  });
}

/** 예치금 충전 (보통예금 차변 / 회원 예치금 대변). requestId 가 같으면 한 번만 기록된다 */
export async function chargeDeposit(memberId: number, amount: number, requestId: string) {
  await wait();
  return write((db, now) =>
    engine.postManual(
      db,
      {
        eventType: "DEPOSIT_CHARGED",
        eventId: `deposit_charge:${requestId}`,
        referenceId: `member:${memberId}`,
        effectiveAt: now,
        amount,
        memberId,
      },
      now,
    ),
  );
}

/** 결산 정리 분개 기록. requestId 가 같으면 한 번만 기록된다 */
export async function postAdjustingEntry(adjustmentType: string, amount: number, memo: string, requestId: string) {
  await wait();
  return write((db, now) =>
    engine.postManual(
      db,
      {
        eventType: "ADJUSTING_ENTRY",
        eventId: `adjustment:${requestId}`,
        referenceId: `adjustment:${adjustmentType}`,
        effectiveAt: now,
        amount,
        adjustmentType,
        memo: memo || null,
      },
      now,
    ),
  );
}

/** 시산표: 수정 후(adjusted)는 지금 잔액, 수정 전은 결산 정리 분개를 뺀 잔액 */
export async function getTrialBalance(adjusted: boolean): Promise<LedgerAccount[]> {
  return read((db) => engine.trialBalance(db, adjusted));
}

/** 기록한 결산 정리 분개 (최신순, 최대 100건) */
export async function getAdjustingEntries(): Promise<Page<LedgerTransaction>> {
  return read((db) => engine.listTransactions(db, BOARD_SIZE, "ADJUSTING_ENTRY"));
}

/** 회원 예치금 계정과 잔액. 계정이 아직 없으면 null */
export async function getMemberAccount(memberId: number): Promise<LedgerAccount | null> {
  return read((db) => {
    try {
      return engine.memberAccount(db, memberId);
    } catch (e) {
      if (e instanceof engine.ApiError && e.status === 404) return null;
      throw e;
    }
  });
}

/** 계정과 잔액, 계정별 원장(최신 분개부터 size 건) */
export async function getAccountLedger(accountId: number, size: number): Promise<AccountLedger> {
  return read((db) => ({ account: engine.account(db, accountId), entries: engine.accountEntries(db, accountId, size) }));
}
