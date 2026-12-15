// 화면 모델 (backend api.ledger.com 응답과 같은 모양, lib/local/engine 이 만든다)
// (MemberWebResponse, OrderWebResponse, OrderHistoryWebResponse, PageWebResponse,
//  LedgerTransactionWebResponse, LedgerEntryWebResponse, LedgerAccountWebResponse, AccountEntryWebResponse,
//  AccountingPeriodWebResponse, PeriodTrialBalanceWebResponse, DemoDataWebResponse)

export type Member = {
  id: number;
  email: string;
  createdAt: string;
  updatedAt: string;
};

export type PayMethod = "CARD" | "BANK_TRANSFER" | "MOBILE";

export type OrderStatus =
  | "CREATED"
  | "PAID"
  | "PREPARING"
  | "SHIPPING"
  | "DELIVERED"
  | "CONFIRMED"
  | "CANCELLED"
  | "RETURN_REQUESTED"
  | "RETURNED";

export type Order = {
  no: number;
  buyerId: number;
  sellerId: number;
  payMethod: PayMethod;
  /** 수수료를 뺀 금액 (판매자 정산금) */
  amount: number;
  fee: number;
  /** 저장 금액 = 예치금 + 결제 총액 = amount + fee */
  totalAmount: number;
  /** 예치금 사용 금액 (주문할 때 원장에 예약된다) */
  depositAmount: number;
  /** 결제 총액: 결제수단으로 낼 금액 = totalAmount - depositAmount */
  paymentAmount: number;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
};

export type OrderHistory = {
  id: number;
  orderNo: number;
  /** 생성 이력은 null */
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  changedBy: number;
  reason: string | null;
  createdAt: string;
};

export type Page<T> = {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
};

export type Direction = "DEBIT" | "CREDIT";

/** 분개 한 줄 (ledger_entries + 계정 이름) */
export type LedgerEntry = {
  entryId: number;
  transactionId: number;
  accountId: number;
  accountCode: string;
  accountName: string;
  direction: Direction;
  amount: number;
  createdAt: string;
};

/** 원장 거래 (ledger_transactions + 분개) */
export type LedgerTransaction = {
  transactionId: number;
  eventType: string;
  /** 예: order_history:19 */
  eventId: string;
  /** 예: order:8 */
  referenceId: string;
  effectiveAt: string;
  recordedAt: string;
  /** 메모 (결산 정리 분개, 역분개 등) */
  memo: string | null;
  /** 역분개(REVERSAL)면 원 거래 id, 아니면 null */
  reversalOf: number | null;
  entries: LedgerEntry[];
};

/** 계정과 잔액 (ledger_accounts + ledger_balances). balance 는 정상 잔액 방향 기준 */
export type LedgerAccount = {
  accountId: number;
  accountCode: string;
  accountName: string;
  accountType: string;
  normalBalance: Direction;
  currency: string;
  /** 회원 계정이면 MEMBER */
  ownerType: string | null;
  ownerId: number | null;
  debitTotal: number;
  creditTotal: number;
  balance: number;
  /** 마지막 전기 시각 */
  updatedAt: string;
};

/** 계정별 원장 한 줄 (분개 + 원장 거래) */
export type AccountEntry = {
  entryId: number;
  transactionId: number;
  eventType: string;
  referenceId: string;
  effectiveAt: string;
  direction: Direction;
  amount: number;
  createdAt: string;
};

export type AccountLedger = { account: LedgerAccount; entries: Page<AccountEntry> };

/** 마감한 회계 기간 (한국 시간 기준 한 달, [startAt, endAt)) */
export type AccountingPeriod = {
  /** 예: 2026-11 */
  period: string;
  startAt: string;
  endAt: string;
  closedAt: string;
};

/** 기간 시산표의 계정 한 줄. 잔액은 정상 잔액 방향 기준 */
export type PeriodAccountBalance = {
  accountId: number;
  accountCode: string;
  accountName: string;
  accountType: string;
  normalBalance: Direction;
  ownerType: string | null;
  ownerId: number | null;
  /** 기초 잔액 (직전 기간 기말 잔액) */
  openingBalance: number;
  /** 이 기간 차변·대변 합 (정리 분개·마감 분개 포함) */
  periodDebit: number;
  periodCredit: number;
  /** 그중 결산 정리 분개 몫 */
  adjustingDebit: number;
  adjustingCredit: number;
  /** 그중 마감 분개 몫 (손익 계정 → 이익잉여금) */
  closingDebit: number;
  closingCredit: number;
  /** 정리·마감 분개를 뺀 기말 잔액 (수정 전 시산표) */
  unadjustedClosingBalance: number;
  /** 마감 분개 전 기말 잔액 (수정 후 시산표). 손익 계정은 이 기간 손익 */
  preClosingBalance: number;
  /** 기말 잔액 (마감 분개 후). 마감한 기간의 손익 계정은 0 */
  closingBalance: number;
};

/** 기간 시산표 (PeriodTrialBalanceWebResponse) */
export type PeriodTrialBalance = {
  period: string;
  startAt: string;
  endAt: string;
  closed: boolean;
  /** 마감 전이거나, 마감된 기간 사이의 거래 없는 달이면 null */
  closedAt: string | null;
  /** 당기순이익 (마감 분개 전 수익 - 비용) */
  netIncome: number;
  accounts: PeriodAccountBalance[];
};

/** 데모 데이터 생성 결과 (DemoDataWebResponse) */
export type DemoDataResult = {
  from: string;
  to: string;
  members: number;
  orders: number;
  ledgerTransactions: number;
  /** 실패한 사건 수. 0 이 아니면 브라우저 콘솔을 본다 */
  failures: number;
};

export type BoardData = {
  members: Page<Member>;
  /** 주문 API 를 부를 수 없으면 null (나머지 칸은 그대로 보여준다) */
  orders: Page<Order> | null;
  histories: Page<OrderHistory> | null;
  /** 원장 API 를 부를 수 없으면 null (원장 칸만 비운다) */
  ledger: Page<LedgerTransaction> | null;
};

/** Server Action 결과 (useActionState 상태) */
export type ActionState = { ok: boolean; message: string | null; seq: number };
