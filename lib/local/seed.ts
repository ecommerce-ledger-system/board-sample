// 데모 데이터. 지난 6주 동안 작은 마켓에서 일어난 일을 시간 순으로 엔진에 그대로 실행해서 만든다
// (가입 → 예치금 충전 → 주문 → 상태 변경 → 지난달 말 결산 정리 분개). 그래서 원장·잔액·시산표가 처음부터 맞는다.
// PG 정산 입금·회수는 엔진이 결제완료·결제 후 취소 때 함께 기록한다. 기간 마감은 하지 않는다 (시산표 · 마감에서 직접 해 본다).
// 무작위는 고정 시드라 매번 같은 이야기가 나오고, 시각만 "지금" 기준으로 당겨진다.

import * as engine from "./engine";
import type { Db } from "./engine";
import type { DemoDataResult, PayMethod } from "@/lib/types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HISTORY_DAYS = 42;
const ORDER_COUNT = 130;

const SELLERS = [
  "studio.ondo",
  "hanji.paper.lab",
  "morning.roastery",
  "seoul.knitwear",
  "gamsung.ceramics",
  "jeju.citrus.farm",
  "bookshop.byeol",
  "plant.atelier",
  "leather.workshop.mu",
  "tea.house.dahyang",
].map((id) => `${id}@example.com`);

const BUYERS = [
  "minji.kim",
  "jihoon.park",
  "seoyeon.lee",
  "dohyun.choi",
  "yuna.jung",
  "hyunwoo.kang",
  "soyeon.cho",
  "jaewon.yoon",
  "eunji.jang",
  "taeyang.lim",
  "hana.han",
  "junseo.oh",
  "sumin.seo",
  "minho.shin",
  "jiwoo.kwon",
  "yerin.hwang",
  "sungmin.ahn",
  "dayoung.song",
  "harin.yoo",
  "gunwoo.jeon",
].map((id) => `${id}@example.com`);

const CANCEL_BEFORE_PAY = ["단순 변심", "다른 옵션으로 다시 주문할게요", "결제 수단을 바꾸려고요"];
const CANCEL_AFTER_PAY = ["배송이 늦어져서 취소합니다", "중복 주문", "단순 변심"];
const RETURN_REASONS = ["사이즈가 맞지 않아요", "상품이 파손되어 도착했어요", "사진과 색상이 달라요"];

/** 고정 시드 난수 (mulberry32) */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p: number) => next() < p,
    between: (min: number, max: number) => min + next() * (max - min),
    int: (min: number, max: number) => Math.floor(min + next() * (max - min + 1)),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)],
  };
}

type Who = "buyer" | "seller";
type Event =
  | { t: number; kind: "join"; email: string }
  | { t: number; kind: "charge"; email: string; amount: number; memo?: string; key?: string }
  | { t: number; kind: "reverse"; key: string; memo: string }
  | { t: number; kind: "order"; key: number; buyer: string; seller: string; payMethod: PayMethod; total: number; deposit: "none" | "all" | number }
  | { t: number; kind: "status"; key: number; to: string; by: Who; reason?: string }
  | { t: number; kind: "adjust"; type: string; amount: number; memo: string; autoReverse: boolean };

const roundTo = (n: number, unit: number) => Math.max(unit, Math.round(n / unit) * unit);

/** 상품 가격: 대부분 1~5만 원대, 가끔 고가 */
function price(r: ReturnType<typeof random>): number {
  const roll = r.next();
  if (roll < 0.6) return roundTo(r.between(8_900, 49_000), 100);
  if (roll < 0.9) return roundTo(r.between(50_000, 120_000), 1_000);
  return roundTo(r.between(120_000, 260_000), 1_000);
}

function plan(start: number, end: number): Event[] {
  const r = random(20261213);
  const events: Event[] = [];
  const at = (offset: number) => Math.min(start + offset, end);

  // 가입: 판매자가 먼저 입점하고, 구매자는 첫 주에 걸쳐 들어온다
  SELLERS.forEach((email, i) => events.push({ t: at(i * 3 * HOUR + r.between(0, 2 * HOUR)), kind: "join", email }));
  const joinedAt = new Map<string, number>();
  BUYERS.forEach((email) => {
    const t = at(r.between(1 * DAY, 9 * DAY));
    joinedAt.set(email, t);
    events.push({ t, kind: "join", email });
  });

  // 예치금 충전: 구매자 대부분이 가입 직후 한 번, 일부는 나중에 더
  for (const email of BUYERS) {
    const joined = joinedAt.get(email)!;
    if (r.chance(0.75)) events.push({ t: joined + r.between(10 * MINUTE, 2 * DAY), kind: "charge", email, amount: r.int(3, 30) * 10_000 });
    const more = r.int(0, 2);
    for (let i = 0; i < more; i++) {
      events.push({ t: r.between(joined + 3 * DAY, end - 6 * HOUR), kind: "charge", email, amount: r.int(2, 15) * 10_000 });
    }
  }

  // 같은 충전을 두 번 기록했다가 역분개로 되돌린 경우 (첫 주문이 들어오기 전)
  const first = BUYERS[0];
  const dupAt = Math.max(joinedAt.get(first)! + 3 * HOUR, start + 9 * DAY);
  events.push({ t: dupAt, kind: "charge", email: first, amount: 100_000, memo: "예치금 충전 (중복 기록)", key: "dup" });
  events.push({ t: dupAt + 40 * MINUTE, kind: "reverse", key: "dup", memo: "중복 충전 취소" });

  // 주문과 그 뒤의 상태 변경
  for (let key = 1; key <= ORDER_COUNT; key++) {
    // 최근으로 갈수록 주문이 조금 더 많다 (마켓이 자라는 중)
    const created = start + 10 * DAY + Math.sqrt(r.next()) * (end - start - 10 * DAY - 30 * MINUTE);
    const buyer = r.pick(BUYERS);
    const seller = r.pick(SELLERS);
    const roll = r.next();
    const payMethod: PayMethod = roll < 0.55 ? "CARD" : roll < 0.8 ? "BANK_TRANSFER" : "MOBILE";
    const depositRoll = r.next();
    const deposit = depositRoll < 0.15 ? "all" : depositRoll < 0.35 ? r.int(1, 6) * 5_000 : "none";
    events.push({ t: created, kind: "order", key, buyer, seller, payMethod, total: price(r), deposit });

    // 이 주문의 이야기: 결제 전 취소 / 결제 후 취소 / 반품 / 정상 (구매확정은 대부분)
    const outcome = r.next();
    const steps: { to: string; by: Who; gap: [number, number]; reason?: string }[] = [];
    if (created > end - 30 * HOUR && r.chance(0.55)) {
      // 방금 들어온 주문은 아직 결제 전 (주문생성 상태)
    } else if (outcome < 0.07) {
      steps.push({ to: "CANCELLED", by: "buyer", gap: [10 * MINUTE, 8 * HOUR], reason: r.pick(CANCEL_BEFORE_PAY) });
    } else {
      steps.push({ to: "PAID", by: "buyer", gap: [2 * MINUTE, 3 * HOUR] });
      if (outcome < 0.13) {
        if (r.chance(0.5)) steps.push({ to: "PREPARING", by: "seller", gap: [1 * HOUR, 20 * HOUR] });
        steps.push({ to: "CANCELLED", by: "buyer", gap: [1 * HOUR, 30 * HOUR], reason: r.pick(CANCEL_AFTER_PAY) });
      } else {
        steps.push({ to: "PREPARING", by: "seller", gap: [1 * HOUR, 20 * HOUR] });
        steps.push({ to: "SHIPPING", by: "seller", gap: [4 * HOUR, 40 * HOUR] });
        steps.push({ to: "DELIVERED", by: "seller", gap: [20 * HOUR, 3 * DAY] });
        if (outcome < 0.19) {
          steps.push({ to: "RETURN_REQUESTED", by: "buyer", gap: [5 * HOUR, 2 * DAY], reason: r.pick(RETURN_REASONS) });
          if (r.chance(0.7)) steps.push({ to: "RETURNED", by: "seller", gap: [1 * DAY, 3 * DAY] });
        } else if (r.chance(0.92)) {
          steps.push({ to: "CONFIRMED", by: "buyer", gap: [6 * HOUR, 4 * DAY] });
        }
      }
    }
    // 아직 오지 않은 시각의 변경은 버린다: 최근 주문은 자연스럽게 진행 중 상태로 남는다
    let t = created;
    for (const s of steps) {
      t += r.between(s.gap[0], s.gap[1]);
      if (t > end) break;
      events.push({ t, kind: "status", key, to: s.to, by: s.by, reason: s.reason });
    }
  }

  // 지난달 결산 정리 분개 (지난달 마지막 한 시간, 한국 시간). 미수수익·미지급비용은 이번 달 1일 자동 역분개
  const lastMonthEnd = Date.parse(engine.startOf(engine.monthOf(new Date(end).toISOString())));
  events.push({ t: lastMonthEnd - 60 * MINUTE, kind: "adjust", type: "ACCRUED_EXPENSE", amount: 60_000, memo: "지난달 물류 대행 수수료 미지급분 (청구는 이번 달)", autoReverse: true });
  events.push({ t: lastMonthEnd - 40 * MINUTE, kind: "adjust", type: "ACCRUED_REVENUE", amount: 64_000, memo: "지난달 제휴 광고 수수료 (입금은 이번 달)", autoReverse: true });
  events.push({ t: lastMonthEnd - 20 * MINUTE, kind: "adjust", type: "PREPAID_EXPENSE", amount: 45_000, memo: "다음 달 몫으로 미리 낸 호스팅 비용", autoReverse: false });
  return events.sort((a, b) => a.t - b.t);
}

/** 지금(now) 기준으로 지난 6주의 데모 데이터를 만든다. result 는 데모 데이터 패널에 보여줄 요약 */
export function seedDb(now: Date): { db: Db; result: DemoDataResult } {
  const end = now.getTime() - 5 * MINUTE;
  const start = end - HISTORY_DAYS * DAY;
  const db = engine.createDb(new Date(start - DAY).toISOString());
  const memberId = new Map<string, number>();
  const orderNo = new Map<number, number>();
  const chargeTx = new Map<string, number>();
  let charges = 0;
  let adjustments = 0;
  let failures = 0;

  for (const e of plan(start, end)) {
    const iso = new Date(e.t).toISOString();
    // 모든 사건은 규칙상 성공하도록 짰다: 회원 예치금을 빼는 일은 주문의 예치금 예약뿐이고, 잔액 안에서만 쓴다.
    // 그래서 사건마다 복사본을 만들지 않고 바로 적용한다 (seed 확인 스크립트로 균형·음수 잔액을 확인했다).
    const draft = db;
    try {
      switch (e.kind) {
        case "join":
          memberId.set(e.email, engine.joinMember(draft, e.email, iso).id);
          break;
        case "charge": {
          const tx = engine.postManual(
            draft,
            {
              eventType: "DEPOSIT_CHARGED",
              eventId: `deposit_charge:seed-${++charges}`,
              referenceId: `member:${memberId.get(e.email)}`,
              effectiveAt: iso,
              amount: e.amount,
              memberId: memberId.get(e.email),
              memo: e.memo ?? null,
            },
            iso,
          );
          if (e.key) chargeTx.set(e.key, tx.transactionId);
          break;
        }
        case "reverse":
          engine.reverseManual(draft, chargeTx.get(e.key)!, { effectiveAt: iso, memo: e.memo }, iso);
          break;
        case "order": {
          const buyerId = memberId.get(e.buyer)!;
          const balance = engine.memberAccount(draft, buyerId).balance;
          const wish = e.deposit === "none" ? 0 : e.deposit === "all" ? e.total : e.deposit;
          const deposit = Math.min(wish, e.total, Math.floor(balance / 100) * 100);
          const order = engine.createOrder(
            draft,
            buyerId,
            { sellerId: memberId.get(e.seller)!, payMethod: e.payMethod, totalAmount: e.total - deposit, depositAmount: deposit },
            iso,
          );
          orderNo.set(e.key, order.no);
          break;
        }
        case "status": {
          const no = orderNo.get(e.key);
          if (no === undefined) continue;
          const order = draft.orders.find((o) => o.no === no)!;
          engine.changeOrderStatus(draft, e.by === "buyer" ? order.buyerId : order.sellerId, no, e.to, e.reason ?? null, iso);
          break;
        }
        case "adjust": {
          engine.postManual(
            draft,
            {
              eventType: "ADJUSTING_ENTRY",
              eventId: `adjustment:seed-${++adjustments}`,
              referenceId: `adjustment:${e.type}`,
              effectiveAt: iso,
              amount: e.amount,
              adjustmentType: e.type,
              memo: e.memo,
              autoReverse: e.autoReverse,
            },
            iso,
          );
          break;
        }
      }
    } catch (err) {
      failures++;
      console.warn("seed event skipped", e, err);
    }
  }
  return {
    db,
    result: {
      from: new Date(start).toISOString(),
      to: new Date(end).toISOString(),
      members: db.members.length,
      orders: db.orders.length,
      ledgerTransactions: db.transactions.length,
      failures,
    },
  };
}
