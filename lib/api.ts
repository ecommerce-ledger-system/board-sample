// board 의 lib/backend.ts 와 같은 함수들. backend 를 부르는 대신 브라우저 안의 엔진(lib/local)으로 처리한다.
// 응답 모양과 오류 메시지·상태 코드는 backend 와 같다. 쓰기는 진짜 서버처럼 잠깐 기다렸다 끝난다.

import * as engine from "./local/engine";
import { clearAll, read, seedIntoEmpty, write } from "./local/store";
import type {
  AccountingPeriod,
  AccountLedger,
  BoardData,
  DemoDataResult,
  LedgerAccount,
  LedgerTransaction,
  Page,
  PeriodTrialBalance,
} from "./types";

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

/** 모든 계정의 지금 잔액 (미수금·대손충당금 안내용) */
export async function getAccountBalances(): Promise<LedgerAccount[]> {
  return read((db) => engine.trialBalance(db));
}

/** 기록한 결산 정리 분개 (최신순, 최대 100건) */
export async function getAdjustingEntries(): Promise<Page<LedgerTransaction>> {
  return read((db) => engine.listTransactions(db, BOARD_SIZE, { eventType: "ADJUSTING_ENTRY" }));
}

/** 최근 역분개 (최신순, 최대 100건). reversalOf 로 원 거래를 찾는다 */
export async function getReversals(): Promise<Page<LedgerTransaction>> {
  return read((db) => engine.listTransactions(db, BOARD_SIZE, { eventType: "REVERSAL" }));
}

/**
 * 결산 정리 분개 기록. requestId 가 같으면 한 번만 기록된다.
 * autoReverse 면 다음 달 1일 00:00(한국 시간)자 역분개도 함께 기록한다.
 */
export async function postAdjustingEntry(
  adjustmentType: string,
  amount: number,
  memo: string,
  requestId: string,
  autoReverse: boolean,
  effectiveAt: string,
): Promise<LedgerTransaction> {
  await wait();
  return write((db, now) =>
    engine.postManual(
      db,
      {
        eventType: "ADJUSTING_ENTRY",
        eventId: `adjustment:${requestId}`,
        referenceId: `adjustment:${adjustmentType}`,
        effectiveAt,
        amount,
        adjustmentType,
        memo: memo || null,
        autoReverse,
      },
      now,
    ),
  );
}

/**
 * 역분개: 차변·대변을 바꾼 REVERSAL 을 기록한다. 한 거래는 한 번만 역분개되므로 다시 보내도 안전하다.
 * effectiveAt 이 null 이면 지금. 마감된 기간이면 409.
 */
export async function reverseTransaction(transactionId: number, effectiveAt: string | null, memo: string): Promise<LedgerTransaction> {
  await wait();
  return write((db, now) => engine.reverseManual(db, transactionId, { effectiveAt, memo: memo || null }, now));
}

/** 한 주문의 원장 거래 (최신순, 최대 100건) */
export async function getOrderTransactions(orderNo: number): Promise<Page<LedgerTransaction>> {
  return read((db) => engine.listTransactions(db, BOARD_SIZE, { referenceId: `order:${orderNo}` }));
}

/** 처음 기록한 원장 거래 (거래가 없으면 null) */
export async function getFirstTransaction(): Promise<LedgerTransaction | null> {
  return read((db) => engine.firstTransaction(db));
}

/** 마감한 회계 기간 (최신순) */
export async function getClosedPeriods(): Promise<AccountingPeriod[]> {
  return read((db) => engine.closedPeriods(db));
}

/** 기간 시산표 (period 예: 2026-11). 마감 전 기간은 지금까지의 분개로 계산한 값 */
export async function getPeriodTrialBalance(period: string): Promise<PeriodTrialBalance> {
  return read((db) => engine.periodTrialBalance(db, period));
}

/** 기간 마감 (마감 분개 기록 포함) */
export async function closePeriod(period: string): Promise<PeriodTrialBalance> {
  await wait();
  return write((db, now) => engine.closePeriod(db, period, now));
}

/** 기간 마감 취소 (가장 최근에 마감한 기간만) */
export async function reopenPeriod(period: string): Promise<PeriodTrialBalance> {
  await wait();
  return write((db, now) => engine.reopenPeriod(db, period, now));
}

/** 데모 데이터 생성 (지난 6주). 데이터가 하나라도 있으면 409 */
export async function generateDemoData(): Promise<DemoDataResult> {
  await wait();
  return seedIntoEmpty();
}

/** 전체 초기화: 회원·주문·원장·마감 기간을 모두 지운다 (직접 넣은 데이터 포함) */
export async function deleteAllData(): Promise<void> {
  await wait();
  clearAll();
}

/** 예치금 충전 (보통예금 차변 / 회원 예치금 대변). requestId 가 같으면 한 번만 기록된다 */
export async function chargeDeposit(memberId: number, amount: number, requestId: string): Promise<LedgerTransaction> {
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
