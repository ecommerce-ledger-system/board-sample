// backend(api.ledger.com) 의 회원·주문·원장 규칙을 브라우저 안에서 그대로 흉내 낸 엔진.
// 상태(Db)는 순수 데이터이고, 함수들은 Db 를 고친다. 원자성은 부르는 쪽(store)이 복사본에 적용하고 성공할 때만 바꿔 끼워 지킨다.
//
// 규칙의 출처 (backend):
//   계정과목   ledger/domain/SystemAccount, LedgerAccount (회원 계정 코드 = 10000 + 회원 id)
//   분개 규칙  ledger/domain/LedgerEventType, AdjustmentType
//   전기       ledger/domain/LedgerBalance (회원 예치금은 0 아래로 못 내려감)
//   주문       order/domain/Order, OrderStatus, FeePolicy
//   주문→원장  usecase/order/ledger/OrderLedgerPostings (결제완료 직후 PG 정산 입금, 결제 후 취소의 정산 회수 포함)
//   역분개     ledger/domain/LedgerTransaction#reversal, usecase/ledger/impl/ReverseLedgerTransactionUseCaseImpl
//   회계 기간  ledger/domain/AccountingPeriod, PeriodBalance, PeriodTrialBalance, ledger/application/LedgerPeriodService

import type {
  AccountEntry,
  AccountingPeriod,
  Direction,
  LedgerAccount,
  LedgerEntry,
  LedgerTransaction,
  Member,
  Order,
  OrderHistory,
  OrderStatus,
  Page,
  PayMethod,
  PeriodAccountBalance,
  PeriodTrialBalance,
} from "@/lib/types";

/** backend 오류 응답과 같은 의미의 상태 코드와 메시지 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const badRequest = (m: string) => new ApiError(400, m);
const forbidden = (m: string) => new ApiError(403, m);
const notFound = (m: string) => new ApiError(404, m);
const conflict = (m: string) => new ApiError(409, m);

// ── 저장 모델 ──────────────────────────────────────────────

type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";

type StoredAccount = Omit<LedgerAccount, "debitTotal" | "creditTotal" | "balance" | "updatedAt"> & { createdAt: string };
type StoredBalance = { debitTotal: number; creditTotal: number; balance: number; updatedAt: string };
type StoredTransaction = Omit<LedgerTransaction, "entries">;
type StoredEntry = Omit<LedgerEntry, "accountCode" | "accountName">;

/** 한 기간 한 계정의 잔액 (backend PeriodBalance). 잔액은 정상 잔액 방향 기준 */
type PeriodBalance = {
  accountId: number;
  openingBalance: number;
  periodDebit: number;
  periodCredit: number;
  adjustingDebit: number;
  adjustingCredit: number;
  closingDebit: number;
  closingCredit: number;
  closingBalance: number;
};

/** 마감한 기간 (행이 있으면 마감된 기간이다) */
type StoredPeriod = { period: string; closedAt: string; balances: PeriodBalance[] };

export type Db = {
  version: 2;
  seq: { member: number; order: number; history: number; account: number; transaction: number; entry: number };
  members: Member[];
  orders: Order[];
  histories: OrderHistory[];
  accounts: StoredAccount[];
  /** accountId → 잔액 */
  balances: Record<number, StoredBalance>;
  transactions: StoredTransaction[];
  entries: StoredEntry[];
  /** 마감한 기간, 오래된 것부터 */
  periods: StoredPeriod[];
};

// ── 계정과목 ──────────────────────────────────────────────

const SYSTEM_ACCOUNTS = {
  ORDINARY_DEPOSIT: ["1100", "보통예금", "ASSET", "DEBIT"],
  CARD_RECEIVABLE: ["1111", "카드 매출채권", "ASSET", "DEBIT"],
  BAD_DEBT_ALLOWANCE: ["1119", "대손충당금", "ASSET", "CREDIT"],
  BANK_TRANSFER_RECEIVABLE: ["1120", "계좌이체 미수금", "ASSET", "DEBIT"],
  MOBILE_RECEIVABLE: ["1130", "휴대폰 결제 미수금", "ASSET", "DEBIT"],
  PREPAID_FUND: ["1140", "선불충전금 관리 자산", "ASSET", "DEBIT"],
  ACCRUED_REVENUE: ["1150", "미수수익", "ASSET", "DEBIT"],
  PREPAID_EXPENSE: ["1160", "선급비용", "ASSET", "DEBIT"],
  ORDER_PAYMENT_HOLDING: ["2100", "주문결제보관금", "LIABILITY", "CREDIT"],
  DEPOSIT_RESERVATION: ["2110", "예치금 결제 예약금", "LIABILITY", "CREDIT"],
  ACCRUED_EXPENSE: ["2200", "미지급비용", "LIABILITY", "CREDIT"],
  UNEARNED_REVENUE: ["2300", "선수수익", "LIABILITY", "CREDIT"],
  RETAINED_EARNINGS: ["3100", "이익잉여금", "EQUITY", "CREDIT"],
  FEE_REVENUE: ["4100", "판매수수료 수익", "REVENUE", "CREDIT"],
  COMMISSION_EXPENSE: ["5100", "지급수수료", "EXPENSE", "DEBIT"],
  BAD_DEBT_EXPENSE: ["5200", "대손상각비", "EXPENSE", "DEBIT"],
} as const satisfies Record<string, readonly [string, string, AccountType, Direction]>;

type SystemAccount = keyof typeof SYSTEM_ACCOUNTS;

const ADJUSTMENTS = {
  ACCRUED_REVENUE: ["ACCRUED_REVENUE", "FEE_REVENUE"],
  ACCRUED_EXPENSE: ["COMMISSION_EXPENSE", "ACCRUED_EXPENSE"],
  PREPAID_EXPENSE: ["PREPAID_EXPENSE", "COMMISSION_EXPENSE"],
  UNEARNED_REVENUE: ["FEE_REVENUE", "UNEARNED_REVENUE"],
  BAD_DEBT_ALLOWANCE: ["BAD_DEBT_EXPENSE", "BAD_DEBT_ALLOWANCE"],
} as const satisfies Record<string, readonly [SystemAccount, SystemAccount]>;

type AdjustmentType = keyof typeof ADJUSTMENTS;

const MEMBER_CODE_BASE = 10_000;

/** 빈 저장소: 시스템 계정 16개와 0원 잔액 */
export function createDb(now: string): Db {
  const db: Db = {
    version: 2,
    seq: { member: 0, order: 0, history: 0, account: 0, transaction: 0, entry: 0 },
    members: [],
    orders: [],
    histories: [],
    accounts: [],
    balances: {},
    transactions: [],
    entries: [],
    periods: [],
  };
  for (const [code, name, type, normal] of Object.values(SYSTEM_ACCOUNTS)) {
    openAccount(db, { accountCode: code, accountName: name, accountType: type, normalBalance: normal, ownerType: null, ownerId: null }, now);
  }
  return db;
}

function openAccount(
  db: Db,
  a: Pick<StoredAccount, "accountCode" | "accountName" | "accountType" | "normalBalance" | "ownerType" | "ownerId">,
  now: string,
): StoredAccount {
  const account: StoredAccount = { ...a, accountId: ++db.seq.account, currency: "KRW", createdAt: now };
  db.accounts.push(account);
  db.balances[account.accountId] = { debitTotal: 0, creditTotal: 0, balance: 0, updatedAt: now };
  return account;
}

function systemAccount(db: Db, key: SystemAccount): StoredAccount {
  const code = SYSTEM_ACCOUNTS[key][0];
  const found = db.accounts.find((a) => a.accountCode === code);
  if (!found) throw new ApiError(500, `원장 계정이 준비되지 않았습니다: account_code=${code}`);
  return found;
}

function findMemberAccount(db: Db, memberId: number): StoredAccount | undefined {
  return db.accounts.find((a) => a.ownerType === "MEMBER" && a.ownerId === memberId);
}

/** 회원 예치금 계정. 없으면 만든다 */
export function ensureMemberAccount(db: Db, memberId: number, now: string): StoredAccount {
  return (
    findMemberAccount(db, memberId) ??
    openAccount(
      db,
      {
        accountCode: String(MEMBER_CODE_BASE + memberId),
        accountName: `회원 예치금 (회원 #${memberId})`,
        accountType: "LIABILITY",
        normalBalance: "CREDIT",
        ownerType: "MEMBER",
        ownerId: memberId,
      },
      now,
    )
  );
}

const balanceChange = (a: StoredAccount, debit: number, credit: number) =>
  a.normalBalance === "DEBIT" ? debit - credit : credit - debit;

// ── 분개 규칙 ──────────────────────────────────────────────

type AccountRef = { system: SystemAccount } | { member: number };
type Posting = { account: AccountRef; direction: Direction; amount: number };
/** 마감 분개로 0 으로 만들 손익 계정과 마감 직전 잔액 (backend ClosingLine) */
type ClosingLine = { account: SystemAccount; balance: number };
type PostingInput = {
  amount: number;
  buyerId?: number;
  sellerId?: number;
  /** 판매수수료 (PURCHASE_CONFIRMED), PG 수수료 (*_SETTLEMENT_RECEIVED, *_SETTLEMENT_CANCELLED) */
  fee?: number;
  memberId?: number;
  adjustmentType?: AdjustmentType;
  closingLines?: ClosingLine[];
};

const debit = (account: AccountRef, amount: number): Posting => ({ account, direction: "DEBIT", amount });
const credit = (account: AccountRef, amount: number): Posting => ({ account, direction: "CREDIT", amount });
const sys = (system: SystemAccount): AccountRef => ({ system });
const member = (id: number): AccountRef => ({ member: id });
const opposite = (d: Direction): Direction => (d === "DEBIT" ? "CREDIT" : "DEBIT");

const paymentCompleted = (receivable: SystemAccount) => (i: PostingInput) => [
  debit(sys(receivable), i.amount),
  credit(sys("ORDER_PAYMENT_HOLDING"), i.amount),
];
const paymentReversed = (receivable: SystemAccount) => (i: PostingInput) => [
  debit(sys("ORDER_PAYMENT_HOLDING"), i.amount),
  credit(sys(receivable), i.amount),
];
/** 정산 입금: 받을 돈(채권) 전액이 줄고, 수수료를 뺀 만큼 보통예금이, 수수료만큼 지급수수료가 는다 */
const settlementReceived = (receivable: SystemAccount) => (i: PostingInput) => {
  const fee = i.fee!;
  const cash = debit(sys("ORDINARY_DEPOSIT"), i.amount - fee);
  const settled = credit(sys(receivable), i.amount);
  return fee > 0 ? [cash, debit(sys("COMMISSION_EXPENSE"), fee), settled] : [cash, settled];
};
/** 정산 회수: 정산 입금의 반대. 채권이 다시 늘고, 보통예금과 지급수수료가 입금 때만큼 준다 */
const settlementCancelled = (receivable: SystemAccount) => (i: PostingInput) => {
  const fee = i.fee!;
  const restored = debit(sys(receivable), i.amount);
  const cash = credit(sys("ORDINARY_DEPOSIT"), i.amount - fee);
  return fee > 0 ? [restored, cash, credit(sys("COMMISSION_EXPENSE"), fee)] : [restored, cash];
};
const requireBuyer = (i: PostingInput) => (i.buyerId == null ? "buyerId 가 필요합니다." : null);
const requireSettlementFee = (i: PostingInput) => {
  if (i.fee == null) return "fee(PG 수수료) 가 필요합니다. 없으면 0 을 보내세요.";
  if (i.fee < 0 || i.fee >= i.amount) return "fee 는 0 이상, amount 보다 작아야 합니다.";
  return null;
};

const isIncomeStatement = (type: AccountType) => type === "REVENUE" || type === "EXPENSE";

/** 손익 계정 잔액을 0 으로 만들고 순이익을 이익잉여금으로 넘기는 분개. 잔액이 모두 0 이면 빈 목록 */
function closingPostings(lines: ClosingLine[]): Posting[] {
  const postings: Posting[] = [];
  let netIncome = 0;
  for (const { account, balance } of lines) {
    if (balance === 0) continue;
    const [, , type, normal] = SYSTEM_ACCOUNTS[account];
    // 정상 잔액 방향의 반대쪽에 잔액만큼 기록하면 0 이 된다 (음수 잔액이면 같은 쪽)
    postings.push({ account: sys(account), direction: balance > 0 ? opposite(normal) : normal, amount: Math.abs(balance) });
    netIncome += type === "REVENUE" ? balance : -balance;
  }
  if (netIncome > 0) postings.push(credit(sys("RETAINED_EARNINGS"), netIncome));
  else if (netIncome < 0) postings.push(debit(sys("RETAINED_EARNINGS"), -netIncome));
  return postings;
}

type EventRule = { manual: boolean; validate?: (i: PostingInput) => string | null; postings: (i: PostingInput) => Posting[] };

export const EVENT_RULES = {
  CREDIT_CARD_PAYMENT_COMPLETED: { manual: false, postings: paymentCompleted("CARD_RECEIVABLE") },
  BANK_TRANSFER_PAYMENT_COMPLETED: { manual: false, postings: paymentCompleted("BANK_TRANSFER_RECEIVABLE") },
  MOBILE_PAYMENT_COMPLETED: { manual: false, postings: paymentCompleted("MOBILE_RECEIVABLE") },
  CREDIT_CARD_PAYMENT_CANCELLED: { manual: false, postings: paymentReversed("CARD_RECEIVABLE") },
  MOBILE_PAYMENT_CANCELLED: { manual: false, postings: paymentReversed("MOBILE_RECEIVABLE") },
  /** 계좌이체 결제 후 취소: 구매자 회원 예치금으로 돌려준다 */
  BANK_TRANSFER_PAYMENT_CANCELLED: {
    manual: false,
    validate: requireBuyer,
    postings: (i) => [debit(sys("ORDER_PAYMENT_HOLDING"), i.amount), credit(member(i.buyerId!), i.amount)],
  },
  PURCHASE_CONFIRMED: {
    manual: false,
    validate: (i) => {
      if (i.sellerId == null) return "sellerId 가 필요합니다.";
      if (i.fee == null) return "fee 가 필요합니다.";
      if (i.fee < 0 || i.fee >= i.amount) return "fee 는 0 이상, amount 보다 작아야 합니다.";
      return null;
    },
    postings: (i) => {
      const fee = i.fee!;
      const lines = [debit(sys("ORDER_PAYMENT_HOLDING"), i.amount), credit(member(i.sellerId!), i.amount - fee)];
      return fee > 0 ? [...lines, credit(sys("FEE_REVENUE"), fee)] : lines;
    },
  },
  DEPOSIT_CHARGED: {
    manual: true,
    validate: (i) => (i.memberId == null ? "memberId 가 필요합니다." : null),
    postings: (i) => [debit(sys("ORDINARY_DEPOSIT"), i.amount), credit(member(i.memberId!), i.amount)],
  },
  DEPOSIT_RESERVED: {
    manual: false,
    validate: requireBuyer,
    postings: (i) => [debit(member(i.buyerId!), i.amount), credit(sys("DEPOSIT_RESERVATION"), i.amount)],
  },
  DEPOSIT_PAYMENT_COMPLETED: {
    manual: false,
    postings: (i) => [debit(sys("DEPOSIT_RESERVATION"), i.amount), credit(sys("ORDER_PAYMENT_HOLDING"), i.amount)],
  },
  DEPOSIT_RESERVATION_RELEASED: {
    manual: false,
    validate: requireBuyer,
    postings: (i) => [debit(sys("DEPOSIT_RESERVATION"), i.amount), credit(member(i.buyerId!), i.amount)],
  },
  DEPOSIT_PAYMENT_CANCELLED: {
    manual: false,
    validate: requireBuyer,
    postings: (i) => [debit(sys("ORDER_PAYMENT_HOLDING"), i.amount), credit(member(i.buyerId!), i.amount)],
  },
  ADJUSTING_ENTRY: {
    manual: true,
    validate: (i) => (i.adjustmentType == null ? "adjustmentType 이 필요합니다." : null),
    postings: (i) => {
      const [d, c] = ADJUSTMENTS[i.adjustmentType!];
      return [debit(sys(d), i.amount), credit(sys(c), i.amount)];
    },
  },
  /** PG 정산 입금 (결제완료 직후): 보통예금 amount - fee, 지급수수료 fee / 결제수단 채권 amount */
  CREDIT_CARD_SETTLEMENT_RECEIVED: { manual: false, validate: requireSettlementFee, postings: settlementReceived("CARD_RECEIVABLE") },
  BANK_TRANSFER_SETTLEMENT_RECEIVED: {
    manual: false,
    validate: requireSettlementFee,
    postings: settlementReceived("BANK_TRANSFER_RECEIVABLE"),
  },
  MOBILE_SETTLEMENT_RECEIVED: { manual: false, validate: requireSettlementFee, postings: settlementReceived("MOBILE_RECEIVABLE") },
  /** PG 정산 회수 (카드·휴대폰 결제 후 취소): 정산 입금의 반대 */
  CREDIT_CARD_SETTLEMENT_CANCELLED: {
    manual: false,
    validate: requireSettlementFee,
    postings: settlementCancelled("CARD_RECEIVABLE"),
  },
  MOBILE_SETTLEMENT_CANCELLED: { manual: false, validate: requireSettlementFee, postings: settlementCancelled("MOBILE_RECEIVABLE") },
  /** 마감 분개: 기간 마감 때 원장이 직접 기록한다. 손익 계정을 0 으로, 차액(당기순이익)은 이익잉여금(3100)으로 */
  CLOSING_ENTRY: {
    manual: false,
    validate: (i) => (i.closingLines?.length ? null : "closingLines 가 필요합니다."),
    postings: (i) => closingPostings(i.closingLines!),
  },
} satisfies Record<string, EventRule>;

/** 분개 규칙이 있는 이벤트. 역분개(REVERSAL)는 규칙이 아니라 원 거래로 만든다 */
export type EventType = keyof typeof EVENT_RULES;

const MANUAL_NAMES = Object.entries(EVENT_RULES as Record<string, EventRule>)
  .filter(([, r]) => r.manual)
  .map(([name]) => name)
  .join(", ");

type PostCommand = {
  eventType: EventType;
  eventId: string;
  referenceId: string;
  effectiveAt: string;
  input: PostingInput;
  memo: string | null;
};

type TransactionResult = { transactionId: number; created: boolean };

/**
 * 분개 규칙대로 거래·분개를 기록하고 잔액에 전기한다. 같은 (eventType, eventId) 가 있으면 기존 거래를 돌려준다.
 * 회원 예치금이 0 아래로 내려가거나 마감된 기간이면 409 (Db 일부가 바뀐 채로 던지므로, 부르는 쪽은 복사본에서 불러야 한다).
 */
export function post(db: Db, cmd: PostCommand, now: string): TransactionResult {
  const existing = db.transactions.find((t) => t.eventType === cmd.eventType && t.eventId === cmd.eventId);
  if (existing) return { transactionId: existing.transactionId, created: false };

  const rule: EventRule = EVENT_RULES[cmd.eventType];
  if (!Number.isSafeInteger(cmd.input.amount) || cmd.input.amount <= 0) throw badRequest("amount 는 0보다 커야 합니다.");
  const invalid = rule.validate?.(cmd.input);
  if (invalid) throw badRequest(invalid);
  const resolve = (ref: AccountRef) => ("system" in ref ? systemAccount(db, ref.system) : ensureMemberAccount(db, ref.member, now));
  const lines = rule.postings(cmd.input).map((p) => ({ account: resolve(p.account), direction: p.direction, amount: p.amount }));
  const transactionId = record(
    db,
    { eventType: cmd.eventType, eventId: cmd.eventId, referenceId: cmd.referenceId, effectiveAt: cmd.effectiveAt, memo: cmd.memo, reversalOf: null },
    lines,
    now,
  );
  return { transactionId, created: true };
}

/**
 * 거래를 역분개한다: 같은 계정·금액에 차변·대변을 바꾼 REVERSAL 거래. eventId 는 원 거래 id 라 한 거래는 한 번만 역분개된다.
 * 이미 역분개했으면 그 역분개를 돌려준다. effectiveAt 이 null 이면 지금.
 */
export function reverse(db: Db, transactionId: number, effectiveAt: string | null, memo: string | null, now: string): TransactionResult {
  const original = findTransaction(db, transactionId);
  const existing = db.transactions.find((t) => t.eventType === "REVERSAL" && t.eventId === String(transactionId));
  if (existing) return { transactionId: existing.transactionId, created: false };
  if (original.eventType === "REVERSAL") throw badRequest(`역분개는 다시 역분개할 수 없습니다. transactionId=${transactionId}`);
  if (memo && memo.length > 200) throw badRequest("memo 는 200자를 넘을 수 없습니다.");
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  const lines = db.entries
    .filter((e) => e.transactionId === transactionId)
    .map((e) => ({ account: accounts.get(e.accountId)!, direction: opposite(e.direction), amount: e.amount }));
  const id = record(
    db,
    {
      eventType: "REVERSAL",
      eventId: String(transactionId),
      referenceId: original.referenceId,
      effectiveAt: effectiveAt ?? now,
      memo,
      reversalOf: transactionId,
    },
    lines,
    now,
  );
  return { transactionId: id, created: true };
}

function findTransaction(db: Db, transactionId: number): StoredTransaction {
  const t = db.transactions.find((x) => x.transactionId === transactionId);
  if (!t) throw notFound(`원장 거래를 찾을 수 없습니다. transactionId=${transactionId}`);
  return t;
}

/** 거래·분개를 저장하고 잔액에 전기한 뒤, effectiveAt 이 마감된 기간이 아닌지 본다 (backend LedgerService#saveAndPost) */
function record(
  db: Db,
  tx: Omit<StoredTransaction, "transactionId" | "recordedAt">,
  lines: { account: StoredAccount; direction: Direction; amount: number }[],
  now: string,
): number {
  const transactionId = ++db.seq.transaction;
  db.transactions.push({ ...tx, transactionId, recordedAt: now });
  const deltas = new Map<number, { account: StoredAccount; debit: number; credit: number }>();
  for (const { account, direction, amount } of lines) {
    db.entries.push({ entryId: ++db.seq.entry, transactionId, accountId: account.accountId, direction, amount, createdAt: now });
    const d = deltas.get(account.accountId) ?? { account, debit: 0, credit: 0 };
    if (direction === "DEBIT") d.debit += amount;
    else d.credit += amount;
    deltas.set(account.accountId, d);
  }
  for (const id of [...deltas.keys()].sort((a, b) => a - b)) {
    const { account, debit: dr, credit: cr } = deltas.get(id)!;
    const b = db.balances[id];
    const next = b.balance + balanceChange(account, dr, cr);
    if (account.ownerType === "MEMBER" && next < 0) {
      throw conflict(`예치금 잔액이 부족합니다. (회원 #${account.ownerId}, 잔액 ${b.balance}원, 사용 ${dr - cr}원)`);
    }
    db.balances[id] = { debitTotal: b.debitTotal + dr, creditTotal: b.creditTotal + cr, balance: next, updatedAt: now };
  }
  requireOpenPeriod(db, tx.effectiveAt);
  return transactionId;
}

// ── 회원 ──────────────────────────────────────────────

const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function joinMember(db: Db, email: string, now: string): Member {
  const trimmed = email.trim();
  if (!trimmed) throw badRequest("email은 필수입니다.");
  if (trimmed.length > 255) throw badRequest("email은 255자를 넘을 수 없습니다.");
  if (!EMAIL_SHAPE.test(trimmed)) throw badRequest("email 형식이 올바르지 않습니다.");
  if (db.members.some((m) => m.email === trimmed)) throw conflict("이미 가입된 이메일입니다.");
  const created: Member = { id: ++db.seq.member, email: trimmed, createdAt: now, updatedAt: now };
  db.members.push(created);
  ensureMemberAccount(db, created.id, now); // 가입하면 회원 예치금 계정도 만든다
  return created;
}

const memberExists = (db: Db, id: number) => db.members.some((m) => m.id === id);

// ── 주문 ──────────────────────────────────────────────

const PAY_METHODS: PayMethod[] = ["CARD", "BANK_TRANSFER", "MOBILE"];
const STATUSES: OrderStatus[] = ["CREATED", "PAID", "PREPARING", "SHIPPING", "DELIVERED", "CONFIRMED", "CANCELLED", "RETURN_REQUESTED", "RETURNED"];
type Actor = "BUYER" | "SELLER";

const TRANSITIONS: Partial<Record<OrderStatus, Partial<Record<OrderStatus, Actor>>>> = {
  CREATED: { PAID: "BUYER", CANCELLED: "BUYER" },
  PAID: { PREPARING: "SELLER", CANCELLED: "BUYER" },
  PREPARING: { SHIPPING: "SELLER", CANCELLED: "BUYER" },
  SHIPPING: { DELIVERED: "SELLER" },
  DELIVERED: { CONFIRMED: "BUYER", RETURN_REQUESTED: "BUYER" },
  RETURN_REQUESTED: { RETURNED: "SELLER" },
};

/** 수수료 = 저장 금액의 10%, 원 미만 버림 */
export function feeOf(total: number) {
  const fee = Math.floor(total / 100) * 10 + Math.floor(((total % 100) * 10) / 100);
  return { amount: total - fee, fee };
}

export function createOrder(
  db: Db,
  buyerId: number,
  body: { sellerId: number; payMethod: string; totalAmount: number; depositAmount: number },
  now: string,
): Order {
  const payMethod = body.payMethod as PayMethod;
  if (!PAY_METHODS.includes(payMethod)) throw badRequest(`지원하지 않는 payMethod 입니다. (${body.payMethod}, 가능: ${PAY_METHODS.join(", ")})`);
  if (!memberExists(db, buyerId)) throw notFound(`회원을 찾을 수 없습니다. id=${buyerId}`);
  if (!memberExists(db, body.sellerId)) throw notFound(`판매자를 찾을 수 없습니다. id=${body.sellerId}`);
  if (buyerId === body.sellerId) throw badRequest("자기 자신에게 주문할 수 없습니다.");
  const payment = body.totalAmount;
  const deposit = body.depositAmount;
  if (!Number.isSafeInteger(payment) || !Number.isSafeInteger(deposit) || payment < 0 || deposit < 0 || payment + deposit <= 0) {
    throw badRequest(
      `결제 총액과 예치금은 0 이상이고, 합(저장 금액)은 1원 이상이어야 합니다. (totalAmount=${payment}, depositAmount=${deposit})`,
    );
  }
  const total = payment + deposit;
  const { amount, fee } = feeOf(total);
  const order: Order = {
    no: ++db.seq.order,
    buyerId,
    sellerId: body.sellerId,
    payMethod,
    amount,
    fee,
    totalAmount: total,
    depositAmount: deposit,
    paymentAmount: payment,
    status: "CREATED",
    createdAt: now,
    updatedAt: now,
  };
  db.orders.push(order);
  db.histories.push({ id: ++db.seq.history, orderNo: order.no, fromStatus: null, toStatus: "CREATED", changedBy: buyerId, reason: null, createdAt: now });
  if (deposit > 0) {
    const key = `order:${order.no}`;
    post(db, { eventType: "DEPOSIT_RESERVED", eventId: key, referenceId: key, effectiveAt: now, input: { amount: deposit, buyerId }, memo: null }, now);
  }
  return order;
}

const COMPLETED: Record<PayMethod, EventType> = {
  CARD: "CREDIT_CARD_PAYMENT_COMPLETED",
  BANK_TRANSFER: "BANK_TRANSFER_PAYMENT_COMPLETED",
  MOBILE: "MOBILE_PAYMENT_COMPLETED",
};
const CANCELLED: Record<PayMethod, EventType> = {
  CARD: "CREDIT_CARD_PAYMENT_CANCELLED",
  BANK_TRANSFER: "BANK_TRANSFER_PAYMENT_CANCELLED",
  MOBILE: "MOBILE_PAYMENT_CANCELLED",
};
/** 결제완료 직후 PG 정산 입금 */
const SETTLED: Record<PayMethod, EventType> = {
  CARD: "CREDIT_CARD_SETTLEMENT_RECEIVED",
  BANK_TRANSFER: "BANK_TRANSFER_SETTLEMENT_RECEIVED",
  MOBILE: "MOBILE_SETTLEMENT_RECEIVED",
};
/** 결제 후 취소의 PG 정산 회수. 계좌이체는 회원 예치금으로 환불하므로 정산은 그대로 둔다 */
const SETTLEMENT_CANCELLED: Partial<Record<PayMethod, EventType>> = {
  CARD: "CREDIT_CARD_SETTLEMENT_CANCELLED",
  MOBILE: "MOBILE_SETTLEMENT_CANCELLED",
};
/** PG 수수료율 (천분율): 카드 2.2%, 계좌이체 1.0%, 휴대폰 3.5% */
const PG_FEE_PER_MILLE: Record<PayMethod, number> = { CARD: 22, BANK_TRANSFER: 10, MOBILE: 35 };

/** 결제 금액에 붙는 PG 수수료 (원 미만 버림) */
export const pgFee = (method: PayMethod, payment: number) => Math.floor((payment * PG_FEE_PER_MILLE[method]) / 1000);

export function changeOrderStatus(db: Db, memberId: number, orderNo: number, status: string, reason: string | null, now: string): Order {
  const order = db.orders.find((o) => o.no === orderNo);
  if (!order) throw notFound(`주문을 찾을 수 없습니다. no=${orderNo}`);
  const to = status as OrderStatus;
  if (!STATUSES.includes(to)) throw badRequest(`지원하지 않는 status 입니다. (${status})`);
  if (reason != null && reason.length > 255) throw badRequest("reason은 255자 이하여야 합니다.");
  const actor: Actor | null = memberId === order.buyerId ? "BUYER" : memberId === order.sellerId ? "SELLER" : null;
  if (!actor) throw forbidden("주문에 접근할 권한이 없습니다.");
  const from = order.status;
  const allowed = TRANSITIONS[from]?.[to];
  if (!allowed) throw conflict(`주문 상태를 ${from} 에서 ${to} 로 바꿀 수 없습니다.`);
  if (allowed !== actor) throw forbidden(`${actor} 는 주문을 ${to} 상태로 바꿀 수 없습니다.`);

  order.status = to;
  order.updatedAt = now;
  const history: OrderHistory = { id: ++db.seq.history, orderNo, fromStatus: from, toStatus: to, changedBy: memberId, reason, createdAt: now };
  db.histories.push(history);

  // 주문 이벤트 → 원장 (backend OrderLedgerPostings)
  const requests: { eventType: EventType; input: PostingInput }[] = [];
  const payment = order.paymentAmount;
  const deposit = order.depositAmount;
  if (to === "PAID") {
    const fee = pgFee(order.payMethod, payment);
    requests.push({ eventType: COMPLETED[order.payMethod], input: { amount: payment } });
    requests.push({ eventType: SETTLED[order.payMethod], input: { amount: payment, fee } });
    requests.push({ eventType: "DEPOSIT_PAYMENT_COMPLETED", input: { amount: deposit } });
  } else if (to === "CANCELLED") {
    if (from === "PAID" || from === "PREPARING") {
      requests.push({ eventType: CANCELLED[order.payMethod], input: { amount: payment, buyerId: order.buyerId } });
      const refund = SETTLEMENT_CANCELLED[order.payMethod];
      if (refund) requests.push({ eventType: refund, input: { amount: payment, fee: pgFee(order.payMethod, payment) } });
      requests.push({ eventType: "DEPOSIT_PAYMENT_CANCELLED", input: { amount: deposit, buyerId: order.buyerId } });
    } else {
      requests.push({ eventType: "DEPOSIT_RESERVATION_RELEASED", input: { amount: deposit, buyerId: order.buyerId } });
    }
  } else if (to === "CONFIRMED") {
    requests.push({ eventType: "PURCHASE_CONFIRMED", input: { amount: order.totalAmount, sellerId: order.sellerId, fee: order.fee } });
  }
  for (const r of requests.filter((r) => r.input.amount > 0)) {
    post(
      db,
      { eventType: r.eventType, eventId: `order_history:${history.id}`, referenceId: `order:${orderNo}`, effectiveAt: now, input: r.input, memo: null },
      now,
    );
  }
  return order;
}

// ── 원장 직접 기록 (예치금 충전, 결산 정리 분개), 역분개 ──────────────────

/** ISO 시각으로 맞춘다 ("+09:00" 같은 오프셋도 받는다). 형식이 틀리면 400 */
function instantOf(value: string, field: string): string {
  const t = Date.parse(value);
  if (!value || Number.isNaN(t)) throw badRequest(`${field} 형식이 올바르지 않습니다. (${value})`);
  return new Date(t).toISOString();
}

export function postManual(
  db: Db,
  body: {
    eventType: string;
    eventId: string;
    referenceId: string;
    effectiveAt: string;
    amount: number;
    memberId?: number;
    adjustmentType?: string;
    memo?: string | null;
    autoReverse?: boolean;
  },
  now: string,
): LedgerTransaction {
  if (!(body.eventType in EVENT_RULES)) throw badRequest(`지원하지 않는 eventType 입니다. (${body.eventType})`);
  const eventType = body.eventType as EventType;
  if (!(EVENT_RULES[eventType] as EventRule).manual) {
    throw badRequest(`API 로 기록할 수 없는 eventType 입니다. (${eventType}, 가능: ${MANUAL_NAMES})`);
  }
  if (!body.eventId?.trim()) throw badRequest("eventId는 필수입니다.");
  if (!body.referenceId?.trim()) throw badRequest("referenceId는 필수입니다.");
  if (body.memo && body.memo.length > 200) throw badRequest("memo는 200자 이하여야 합니다.");
  const effectiveAt = instantOf(body.effectiveAt, "effectiveAt");
  const input: PostingInput = { amount: body.amount };
  if (eventType === "DEPOSIT_CHARGED" && body.memberId != null) {
    if (!memberExists(db, body.memberId)) throw badRequest(`회원을 찾을 수 없습니다. memberId=${body.memberId}`);
    input.memberId = body.memberId;
  }
  if (body.autoReverse && eventType !== "ADJUSTING_ENTRY") throw badRequest("autoReverse 는 ADJUSTING_ENTRY 에만 쓸 수 있습니다.");
  if (eventType === "ADJUSTING_ENTRY" && body.adjustmentType != null) {
    if (!(body.adjustmentType in ADJUSTMENTS)) throw badRequest(`지원하지 않는 adjustmentType 입니다. (${body.adjustmentType})`);
    input.adjustmentType = body.adjustmentType as AdjustmentType;
  }
  const memo = body.memo?.trim() ? body.memo.trim() : null;
  const result = post(db, { eventType, eventId: body.eventId, referenceId: body.referenceId, effectiveAt, input, memo }, now);
  // 새로 기록했을 때만 다음 달 1일 00:00(한국 시간)자로 역분개한다. 같은 이벤트 재요청은 처음 요청대로 남는다
  if (body.autoReverse && result.created) {
    const month = monthOf(effectiveAt);
    reverse(db, result.transactionId, endOf(month), `자동 역분개 (${month} 결산 정리 분개)`, now);
  }
  return transactionView(db, result.transactionId);
}

/**
 * 역분개 (API). 직접 기록한 거래(예치금 충전, 결산 정리 분개)만 되돌린다.
 * 주문 거래는 주문 상태 변경으로, 마감 분개는 기간 마감 취소로 되돌린다.
 */
export function reverseManual(
  db: Db,
  transactionId: number,
  body: { effectiveAt: string | null; memo: string | null },
  now: string,
): LedgerTransaction {
  const original = findTransaction(db, transactionId);
  const rule = (EVENT_RULES as Record<string, EventRule>)[original.eventType];
  if (!rule?.manual) {
    throw badRequest(
      `API 로 역분개할 수 있는 거래는 ${MANUAL_NAMES} 뿐입니다. (${original.eventType}: 주문 거래는 주문 상태 변경, 마감 분개는 기간 마감 취소로 되돌립니다)`,
    );
  }
  const effectiveAt = body.effectiveAt == null ? null : instantOf(body.effectiveAt, "effectiveAt");
  const memo = body.memo?.trim() ? body.memo.trim() : null;
  return transactionView(db, reverse(db, transactionId, effectiveAt, memo, now).transactionId);
}

// ── 회계 기간 (한국 시간 기준 한 달, [startAt, endAt)) ──────────────────

const KST_OFFSET = 9 * 60 * 60 * 1000;
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** backend Instant 처럼 밀리초가 0 이면 뺀다 (메시지용) */
const instantText = (iso: string) => iso.replace(".000Z", "Z");

/** 이 시각이 속한 기간 ("2026-11", 한국 시간 기준 달) */
export function monthOf(iso: string): string {
  return new Date(Date.parse(iso) + KST_OFFSET).toISOString().slice(0, 7);
}

/** 기간 시작 (포함): 그달 1일 00:00 한국 시간 */
export function startOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1) - KST_OFFSET).toISOString();
}

/** 기간 끝 (미포함): 다음 달 1일 00:00 한국 시간 */
export function endOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1) - KST_OFFSET).toISOString();
}

function parsePeriod(value: string): string {
  if (!value?.trim()) throw badRequest("기간은 필수입니다. (예: 2026-11)");
  if (!PERIOD_PATTERN.test(value.trim())) throw badRequest(`기간 형식이 올바르지 않습니다. (예: 2026-11, 입력: ${value})`);
  return value.trim();
}

const before = (a: string, b: string) => Date.parse(a) < Date.parse(b);
const latestClosed = (db: Db): StoredPeriod | undefined => db.periods[db.periods.length - 1];

/** effectiveAt 이 마감된 기간에 속하면 기록하지 않는다 */
function requireOpenPeriod(db: Db, effectiveAt: string) {
  const latest = latestClosed(db);
  if (!latest) return;
  const closedThrough = endOf(latest.period);
  if (before(effectiveAt, closedThrough)) {
    throw conflict(
      `${monthOf(effectiveAt)} 기간은 마감되어 기록할 수 없습니다. (effectiveAt=${instantText(effectiveAt)}, ${instantText(closedThrough)} 이전은 마감됨)`,
    );
  }
}

type Movement = Omit<PeriodBalance, "openingBalance" | "closingBalance">;

/**
 * [from, to) 의 분개를 계정별로 합친다. from 이 null 이면 처음부터.
 * 역분개는 원 거래의 종류로 센다 (정리 분개의 역분개는 정리 분개 몫, 마감 분개의 역분개는 마감 분개 몫).
 */
function movements(db: Db, from: string | null, to: string): Map<number, Movement> {
  const byId = new Map(db.transactions.map((t) => [t.transactionId, t]));
  const kindOf = new Map<number, string>();
  for (const t of db.transactions) {
    if (from !== null && before(t.effectiveAt, from)) continue;
    if (!before(t.effectiveAt, to)) continue;
    kindOf.set(t.transactionId, t.reversalOf !== null ? (byId.get(t.reversalOf)?.eventType ?? t.eventType) : t.eventType);
  }
  const sums = new Map<number, Movement>();
  for (const e of db.entries) {
    const kind = kindOf.get(e.transactionId);
    if (kind === undefined) continue;
    const m = sums.get(e.accountId) ?? {
      accountId: e.accountId,
      periodDebit: 0,
      periodCredit: 0,
      adjustingDebit: 0,
      adjustingCredit: 0,
      closingDebit: 0,
      closingCredit: 0,
    };
    const side = e.direction === "DEBIT" ? "Debit" : "Credit";
    m[`period${side}`] += e.amount;
    if (kind === "ADJUSTING_ENTRY") m[`adjusting${side}`] += e.amount;
    if (kind === "CLOSING_ENTRY") m[`closing${side}`] += e.amount;
    sums.set(e.accountId, m);
  }
  return sums;
}

/** 기초 잔액 + 기간 분개 → 기간 잔액. 기초 잔액도 분개도 없는 계정은 뺀다 */
function compute(db: Db, opening: Map<number, number>, moves: Map<number, Movement>): PeriodBalance[] {
  const ids = new Set([...opening.keys(), ...moves.keys()]);
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  return [...ids]
    .map((accountId) => {
      const open = opening.get(accountId) ?? 0;
      const m = moves.get(accountId) ?? {
        accountId,
        periodDebit: 0,
        periodCredit: 0,
        adjustingDebit: 0,
        adjustingCredit: 0,
        closingDebit: 0,
        closingCredit: 0,
      };
      const account = accounts.get(accountId)!;
      return { ...m, openingBalance: open, closingBalance: open + balanceChange(account, m.periodDebit, m.periodCredit) };
    })
    .filter((b) => !(b.openingBalance === 0 && b.periodDebit === 0 && b.periodCredit === 0))
    .sort((a, b) => a.accountId - b.accountId);
}

const closingBalancesOf = (p: StoredPeriod | undefined) => new Map((p?.balances ?? []).map((b) => [b.accountId, b.closingBalance]));

function trialBalanceView(db: Db, month: string, closed: boolean, closedAt: string | null, balances: PeriodBalance[]): PeriodTrialBalance {
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  const lines: PeriodAccountBalance[] = balances
    .map((b) => {
      const a = accounts.get(b.accountId)!;
      const preClosingBalance = b.closingBalance - balanceChange(a, b.closingDebit, b.closingCredit);
      return {
        accountId: a.accountId,
        accountCode: a.accountCode,
        accountName: a.accountName,
        accountType: a.accountType,
        normalBalance: a.normalBalance,
        ownerType: a.ownerType,
        ownerId: a.ownerId,
        openingBalance: b.openingBalance,
        periodDebit: b.periodDebit,
        periodCredit: b.periodCredit,
        adjustingDebit: b.adjustingDebit,
        adjustingCredit: b.adjustingCredit,
        closingDebit: b.closingDebit,
        closingCredit: b.closingCredit,
        unadjustedClosingBalance: preClosingBalance - balanceChange(a, b.adjustingDebit, b.adjustingCredit),
        preClosingBalance,
        closingBalance: b.closingBalance,
      };
    })
    .sort(displayOrder);
  const netIncome = lines.reduce(
    (net, l) => (l.accountType === "REVENUE" ? net + l.preClosingBalance : l.accountType === "EXPENSE" ? net - l.preClosingBalance : net),
    0,
  );
  return { period: month, startAt: startOf(month), endAt: endOf(month), closed, closedAt, netIncome, accounts: lines };
}

/** 기간 시산표. 마감된 기간은 저장된 잔액을, 아니면 직전 마감 잔액과 분개로 그때그때 계산한다 */
export function periodTrialBalance(db: Db, period: string): PeriodTrialBalance {
  const month = parsePeriod(period);
  const stored = db.periods.find((p) => p.period === month);
  if (stored) return trialBalanceView(db, month, true, stored.closedAt, stored.balances);
  const start = startOf(month);
  const end = endOf(month);
  const base = [...db.periods].reverse().find((p) => !before(start, endOf(p.period)));
  // 기초 잔액 = 직전 마감 잔액 + 그 뒤부터 이 기간 시작 전까지의 분개
  const opening = closingBalancesOf(base);
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  for (const m of movements(db, base ? endOf(base.period) : null, start).values()) {
    opening.set(m.accountId, (opening.get(m.accountId) ?? 0) + balanceChange(accounts.get(m.accountId)!, m.periodDebit, m.periodCredit));
  }
  const latest = latestClosed(db);
  const closed = latest !== undefined && !before(endOf(latest.period), end);
  return trialBalanceView(db, month, closed, null, compute(db, opening, movements(db, start, end)));
}

/**
 * 기간 마감: 마감 분개로 손익 계정을 이익잉여금(3100)으로 넘기고, 계정별 기간 잔액을 저장하고, 이후 이 기간으로의 기록을 막는다.
 * 끝난 기간만, 오래된 것부터 차례로 마감한다.
 */
export function closePeriod(db: Db, period: string, now: string): PeriodTrialBalance {
  const month = parsePeriod(period);
  const start = startOf(month);
  const end = endOf(month);
  if (before(now, end)) throw conflict(`${month} 기간이 아직 끝나지 않았습니다. (${instantText(end)} 부터 마감할 수 있습니다)`);
  if (db.periods.some((p) => p.period === month)) throw conflict(`${month} 기간은 이미 마감되었습니다.`);
  const latest = latestClosed(db);
  const closedThrough = latest ? endOf(latest.period) : null;
  if (closedThrough && before(start, closedThrough)) {
    throw conflict(`${month} 기간은 이미 마감된 기간(${latest!.period} 까지)에 포함됩니다.`);
  }
  // 마감선과 이 기간 사이에 거래가 있으면 그 달부터 마감해야 기초 잔액이 맞는다
  const earliest = db.transactions
    .filter((t) => (closedThrough === null || !before(t.effectiveAt, closedThrough)) && before(t.effectiveAt, start))
    .sort((a, b) => Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt))[0];
  if (earliest) throw conflict(`${monthOf(earliest.effectiveAt)} 기간에 마감되지 않은 거래가 있습니다. 그 기간부터 차례로 마감하세요.`);

  const opening = closingBalancesOf(latest);
  const preClosing = compute(db, opening, movements(db, start, end));
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  const systemKeyOf = new Map<string, SystemAccount>(Object.entries(SYSTEM_ACCOUNTS).map(([key, [code]]) => [code, key as SystemAccount]));
  const lines: ClosingLine[] = preClosing
    .filter((b) => b.closingBalance !== 0 && isIncomeStatement(accounts.get(b.accountId)!.accountType as AccountType))
    .map((b) => ({ account: systemKeyOf.get(accounts.get(b.accountId)!.accountCode)!, balance: b.closingBalance }));
  if (lines.length > 0) {
    // 마감 취소 뒤 다시 마감할 수 있으므로 eventId 에 차수를 붙인다 (period:2026-11:1, :2, ...)
    const reference = `period:${month}`;
    const round = db.transactions.filter((t) => t.eventType === "CLOSING_ENTRY" && t.referenceId === reference).length + 1;
    const amount = closingPostings(lines)
      .filter((p) => p.direction === "DEBIT")
      .reduce((sum, p) => sum + p.amount, 0);
    // 기간의 마지막 순간으로 기록해 이 기간에 들어가게 한다 (backend 는 끝 1µs 전, 여기는 1ms 전)
    post(
      db,
      {
        eventType: "CLOSING_ENTRY",
        eventId: `${reference}:${round}`,
        referenceId: reference,
        effectiveAt: new Date(Date.parse(end) - 1).toISOString(),
        input: { amount, closingLines: lines },
        memo: `${month} 마감 분개`,
      },
      now,
    );
  }
  const balances = compute(db, opening, movements(db, start, end));
  db.periods.push({ period: month, closedAt: now, balances });
  return trialBalanceView(db, month, true, now, balances);
}

/**
 * 가장 최근에 마감한 기간의 마감을 취소한다: 저장한 기간 잔액을 지우고, 마감 분개를 같은 시각으로 역분개해 손익 계정 잔액을 되살린다.
 */
export function reopenPeriod(db: Db, period: string, now: string): PeriodTrialBalance {
  const month = parsePeriod(period);
  const stored = db.periods.find((p) => p.period === month);
  if (!stored) throw conflict(`${month} 기간은 마감되지 않았습니다.`);
  const latest = latestClosed(db)!;
  if (latest.period !== month) throw conflict(`가장 최근에 마감한 기간(${latest.period})부터 차례로 마감을 취소하세요.`);
  // 먼저 지워야 마감선이 물러나 이 기간 날짜로 역분개를 기록할 수 있다
  db.periods = db.periods.filter((p) => p !== stored);
  const reference = `period:${month}`;
  for (const closing of db.transactions.filter((t) => t.eventType === "CLOSING_ENTRY" && t.referenceId === reference)) {
    reverse(db, closing.transactionId, closing.effectiveAt, `${month} 마감 취소`, now);
  }
  return periodTrialBalance(db, month);
}

/** 마감한 기간, 최신 순 */
export function closedPeriods(db: Db): AccountingPeriod[] {
  return [...db.periods]
    .reverse()
    .map((p) => ({ period: p.period, startAt: startOf(p.period), endAt: endOf(p.period), closedAt: p.closedAt }));
}

// ── 조회 ──────────────────────────────────────────────

function page<T>(items: T[], pageNo: number, size: number): Page<T> {
  return { content: items.slice(pageNo * size, pageNo * size + size), page: pageNo, size, totalElements: items.length };
}

const byDesc = <T>(key: (t: T) => number) => (a: T, b: T) => key(b) - key(a);

/** 시스템 계정 먼저, 코드 순 (backend LedgerAccount.DISPLAY_ORDER) */
const displayOrder = (a: { ownerType: string | null; accountCode: string }, b: { ownerType: string | null; accountCode: string }) =>
  Number(a.ownerType !== null) - Number(b.ownerType !== null) ||
  a.accountCode.length - b.accountCode.length ||
  a.accountCode.localeCompare(b.accountCode);

export const listMembers = (db: Db, size: number) => page([...db.members].sort(byDesc((m) => m.id)), 0, size);
export const listOrders = (db: Db, size: number) => page([...db.orders].sort(byDesc((o) => o.no)), 0, size);
export const listHistories = (db: Db, size: number) => page([...db.histories].sort(byDesc((h) => h.id)), 0, size);

/** 원장 거래 (최신순). eventType·referenceId 로 거를 수 있다 */
export function listTransactions(
  db: Db,
  size: number,
  filter: { eventType?: string; referenceId?: string } = {},
  pageNo = 0,
): Page<LedgerTransaction> {
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  const entriesByTx = new Map<number, StoredEntry[]>();
  for (const e of db.entries) entriesByTx.set(e.transactionId, [...(entriesByTx.get(e.transactionId) ?? []), e]);
  const filtered = db.transactions
    .filter((t) => (!filter.eventType || t.eventType === filter.eventType) && (!filter.referenceId || t.referenceId === filter.referenceId))
    .sort(byDesc((t) => t.transactionId));
  const p = page(filtered, pageNo, size);
  return {
    ...p,
    content: p.content.map((t) => ({
      ...t,
      entries: (entriesByTx.get(t.transactionId) ?? []).map((e) => {
        const a = accounts.get(e.accountId)!;
        return { ...e, accountCode: a.accountCode, accountName: a.accountName };
      }),
    })),
  };
}

function transactionView(db: Db, transactionId: number): LedgerTransaction {
  const t = findTransaction(db, transactionId);
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  return {
    ...t,
    entries: db.entries
      .filter((e) => e.transactionId === transactionId)
      .map((e) => {
        const a = accounts.get(e.accountId)!;
        return { ...e, accountCode: a.accountCode, accountName: a.accountName };
      }),
  };
}

/** 처음 기록한 원장 거래 (없으면 null) */
export function firstTransaction(db: Db): LedgerTransaction | null {
  const first = db.transactions.reduce<StoredTransaction | null>((min, t) => (!min || t.transactionId < min.transactionId ? t : min), null);
  return first ? transactionView(db, first.transactionId) : null;
}

/** 회원·주문·원장 거래·마감 기간 중 하나라도 있는가 (데모 데이터는 빈 저장소에만 만든다) */
export function hasData(db: Db): boolean {
  return db.members.length > 0 || db.orders.length > 0 || db.transactions.length > 0 || db.periods.length > 0;
}

function accountView(db: Db, a: StoredAccount): LedgerAccount {
  const b = db.balances[a.accountId];
  return {
    accountId: a.accountId,
    accountCode: a.accountCode,
    accountName: a.accountName,
    accountType: a.accountType,
    normalBalance: a.normalBalance,
    currency: a.currency,
    ownerType: a.ownerType,
    ownerId: a.ownerId,
    debitTotal: b.debitTotal,
    creditTotal: b.creditTotal,
    balance: b.balance,
    updatedAt: b.updatedAt,
  };
}

/** 시산표: 모든 계정의 지금 잔액. 시스템 계정 먼저, 코드 순. 수정 전·후 시산표는 기간 시산표로 본다 */
export function trialBalance(db: Db): LedgerAccount[] {
  return [...db.accounts].sort(displayOrder).map((a) => accountView(db, a));
}

export function memberAccount(db: Db, memberId: number): LedgerAccount {
  const a = findMemberAccount(db, memberId);
  if (!a) throw notFound(`회원 계정을 찾을 수 없습니다. memberId=${memberId}`);
  return accountView(db, a);
}

export function account(db: Db, accountId: number): LedgerAccount {
  const a = db.accounts.find((x) => x.accountId === accountId);
  if (!a) throw notFound(`계정을 찾을 수 없습니다. id=${accountId}`);
  return accountView(db, a);
}

/** 계정별 원장, 최신 순 */
export function accountEntries(db: Db, accountId: number, size: number): Page<AccountEntry> {
  account(db, accountId);
  const txs = new Map(db.transactions.map((t) => [t.transactionId, t]));
  const lines = db.entries
    .filter((e) => e.accountId === accountId)
    .sort(byDesc((e) => e.entryId))
    .map((e) => {
      const t = txs.get(e.transactionId)!;
      return {
        entryId: e.entryId,
        transactionId: e.transactionId,
        eventType: t.eventType,
        referenceId: t.referenceId,
        effectiveAt: t.effectiveAt,
        direction: e.direction,
        amount: e.amount,
        createdAt: e.createdAt,
      };
    });
  return page(lines, 0, size);
}
