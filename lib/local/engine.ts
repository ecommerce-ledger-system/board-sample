// backend(api.ledger.com) 의 회원·주문·원장 규칙을 브라우저 안에서 그대로 흉내 낸 엔진.
// 상태(Db)는 순수 데이터이고, 함수들은 Db 를 고친다. 원자성은 부르는 쪽(store)이 복사본에 적용하고 성공할 때만 바꿔 끼워 지킨다.
//
// 규칙의 출처 (backend):
//   계정과목   ledger/domain/SystemAccount, LedgerAccount (회원 계정 코드 = 10000 + 회원 id)
//   분개 규칙  ledger/domain/LedgerEventType, AdjustmentType
//   전기       ledger/domain/LedgerBalance (회원 예치금은 0 아래로 못 내려감)
//   주문       order/domain/Order, OrderStatus, FeePolicy
//   주문→원장  usecase/order/ledger/OrderLedgerPostings

import type {
  AccountEntry,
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

export type Db = {
  version: 1;
  seq: { member: number; order: number; history: number; account: number; transaction: number; entry: number };
  members: Member[];
  orders: Order[];
  histories: OrderHistory[];
  accounts: StoredAccount[];
  /** accountId → 잔액 */
  balances: Record<number, StoredBalance>;
  transactions: StoredTransaction[];
  entries: StoredEntry[];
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
    version: 1,
    seq: { member: 0, order: 0, history: 0, account: 0, transaction: 0, entry: 0 },
    members: [],
    orders: [],
    histories: [],
    accounts: [],
    balances: {},
    transactions: [],
    entries: [],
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
type PostingInput = {
  amount: number;
  buyerId?: number;
  sellerId?: number;
  fee?: number;
  memberId?: number;
  adjustmentType?: AdjustmentType;
};

const debit = (account: AccountRef, amount: number): Posting => ({ account, direction: "DEBIT", amount });
const credit = (account: AccountRef, amount: number): Posting => ({ account, direction: "CREDIT", amount });
const sys = (system: SystemAccount): AccountRef => ({ system });
const member = (id: number): AccountRef => ({ member: id });

const paymentCompleted = (receivable: SystemAccount) => (i: PostingInput) => [
  debit(sys(receivable), i.amount),
  credit(sys("ORDER_PAYMENT_HOLDING"), i.amount),
];
const paymentReversed = (receivable: SystemAccount) => (i: PostingInput) => [
  debit(sys("ORDER_PAYMENT_HOLDING"), i.amount),
  credit(sys(receivable), i.amount),
];
const requireBuyer = (i: PostingInput) => (i.buyerId == null ? "buyerId 가 필요합니다." : null);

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
} satisfies Record<string, EventRule>;

export type EventType = keyof typeof EVENT_RULES;

type PostCommand = {
  eventType: EventType;
  eventId: string;
  referenceId: string;
  effectiveAt: string;
  input: PostingInput;
  memo: string | null;
};

/**
 * 분개 규칙대로 거래·분개를 기록하고 잔액에 전기한다. 같은 (eventType, eventId) 가 있으면 기존 거래를 돌려준다.
 * 회원 예치금이 0 아래로 내려가면 409 (Db 일부가 바뀐 채로 던지므로, 부르는 쪽은 복사본에서 불러야 한다).
 */
export function post(db: Db, cmd: PostCommand, now: string): { transactionId: number; created: boolean } {
  const existing = db.transactions.find((t) => t.eventType === cmd.eventType && t.eventId === cmd.eventId);
  if (existing) return { transactionId: existing.transactionId, created: false };

  const rule: EventRule = EVENT_RULES[cmd.eventType];
  if (!Number.isSafeInteger(cmd.input.amount) || cmd.input.amount <= 0) throw badRequest("amount 는 0보다 커야 합니다.");
  const invalid = rule.validate?.(cmd.input);
  if (invalid) throw badRequest(invalid);
  const postings = rule.postings(cmd.input);

  const resolve = (ref: AccountRef) => ("system" in ref ? systemAccount(db, ref.system) : ensureMemberAccount(db, ref.member, now));
  const transactionId = ++db.seq.transaction;
  db.transactions.push({
    transactionId,
    eventType: cmd.eventType,
    eventId: cmd.eventId,
    referenceId: cmd.referenceId,
    effectiveAt: cmd.effectiveAt,
    recordedAt: now,
    memo: cmd.memo,
  });
  const deltas = new Map<number, { account: StoredAccount; debit: number; credit: number }>();
  for (const p of postings) {
    const account = resolve(p.account);
    db.entries.push({
      entryId: ++db.seq.entry,
      transactionId,
      accountId: account.accountId,
      direction: p.direction,
      amount: p.amount,
      createdAt: now,
    });
    const d = deltas.get(account.accountId) ?? { account, debit: 0, credit: 0 };
    if (p.direction === "DEBIT") d.debit += p.amount;
    else d.credit += p.amount;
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
  return { transactionId, created: true };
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
    requests.push({ eventType: COMPLETED[order.payMethod], input: { amount: payment } });
    requests.push({ eventType: "DEPOSIT_PAYMENT_COMPLETED", input: { amount: deposit } });
  } else if (to === "CANCELLED") {
    if (from === "PAID" || from === "PREPARING") {
      requests.push({ eventType: CANCELLED[order.payMethod], input: { amount: payment, buyerId: order.buyerId } });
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

// ── 원장 직접 기록 (예치금 충전, 결산 정리 분개) ──────────────────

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
  },
  now: string,
): { transactionId: number; created: boolean } {
  if (!(body.eventType in EVENT_RULES)) throw badRequest(`지원하지 않는 eventType 입니다. (${body.eventType})`);
  const eventType = body.eventType as EventType;
  if (!EVENT_RULES[eventType].manual) {
    throw badRequest(`API 로 기록할 수 없는 eventType 입니다. (${eventType}, 가능: DEPOSIT_CHARGED, ADJUSTING_ENTRY)`);
  }
  if (!body.eventId?.trim()) throw badRequest("eventId는 필수입니다.");
  if (!body.referenceId?.trim()) throw badRequest("referenceId는 필수입니다.");
  if (body.memo && body.memo.length > 200) throw badRequest("memo는 200자 이하여야 합니다.");
  const input: PostingInput = { amount: body.amount };
  if (eventType === "DEPOSIT_CHARGED" && body.memberId != null) {
    if (!memberExists(db, body.memberId)) throw badRequest(`회원을 찾을 수 없습니다. memberId=${body.memberId}`);
    input.memberId = body.memberId;
  }
  if (eventType === "ADJUSTING_ENTRY" && body.adjustmentType != null) {
    if (!(body.adjustmentType in ADJUSTMENTS)) throw badRequest(`지원하지 않는 adjustmentType 입니다. (${body.adjustmentType})`);
    input.adjustmentType = body.adjustmentType as AdjustmentType;
  }
  const memo = body.memo?.trim() ? body.memo.trim() : null;
  return post(db, { eventType, eventId: body.eventId, referenceId: body.referenceId, effectiveAt: body.effectiveAt, input, memo }, now);
}

// ── 조회 ──────────────────────────────────────────────

function page<T>(items: T[], pageNo: number, size: number): Page<T> {
  return { content: items.slice(pageNo * size, pageNo * size + size), page: pageNo, size, totalElements: items.length };
}

const byDesc = <T>(key: (t: T) => number) => (a: T, b: T) => key(b) - key(a);

export const listMembers = (db: Db, size: number) => page([...db.members].sort(byDesc((m) => m.id)), 0, size);
export const listOrders = (db: Db, size: number) => page([...db.orders].sort(byDesc((o) => o.no)), 0, size);
export const listHistories = (db: Db, size: number) => page([...db.histories].sort(byDesc((h) => h.id)), 0, size);

export function listTransactions(db: Db, size: number, eventType?: string): Page<LedgerTransaction> {
  const accounts = new Map(db.accounts.map((a) => [a.accountId, a]));
  const entriesByTx = new Map<number, StoredEntry[]>();
  for (const e of db.entries) entriesByTx.set(e.transactionId, [...(entriesByTx.get(e.transactionId) ?? []), e]);
  const filtered = db.transactions.filter((t) => !eventType || t.eventType === eventType).sort(byDesc((t) => t.transactionId));
  const p = page(filtered, 0, size);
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

function accountView(db: Db, a: StoredAccount, adjust?: { debit: number; credit: number }): LedgerAccount {
  const b = db.balances[a.accountId];
  const dr = adjust?.debit ?? 0;
  const cr = adjust?.credit ?? 0;
  return {
    accountId: a.accountId,
    accountCode: a.accountCode,
    accountName: a.accountName,
    accountType: a.accountType,
    normalBalance: a.normalBalance,
    currency: a.currency,
    ownerType: a.ownerType,
    ownerId: a.ownerId,
    debitTotal: b.debitTotal - dr,
    creditTotal: b.creditTotal - cr,
    balance: b.balance - balanceChange(a, dr, cr),
    updatedAt: b.updatedAt,
  };
}

/** 시산표: 시스템 계정 먼저, 코드 순. 수정 전(adjusted=false)은 결산 정리 분개를 뺀 잔액 */
export function trialBalance(db: Db, adjusted: boolean): LedgerAccount[] {
  const adjustments = new Map<number, { debit: number; credit: number }>();
  if (!adjusted) {
    const adjTx = new Set(db.transactions.filter((t) => t.eventType === "ADJUSTING_ENTRY").map((t) => t.transactionId));
    for (const e of db.entries) {
      if (!adjTx.has(e.transactionId)) continue;
      const d = adjustments.get(e.accountId) ?? { debit: 0, credit: 0 };
      if (e.direction === "DEBIT") d.debit += e.amount;
      else d.credit += e.amount;
      adjustments.set(e.accountId, d);
    }
  }
  return [...db.accounts]
    .sort(
      (a, b) =>
        Number(a.ownerType !== null) - Number(b.ownerType !== null) ||
        a.accountCode.length - b.accountCode.length ||
        a.accountCode.localeCompare(b.accountCode),
    )
    .map((a) => accountView(db, a, adjustments.get(a.accountId)));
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
