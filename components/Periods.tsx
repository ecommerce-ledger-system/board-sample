"use client";

import { useEffect, useState } from "react";
import { closeAccountingPeriod, loadPeriods, loadPeriodTrialBalance, reopenAccountingPeriod } from "@/app/actions";
import { ACCOUNT_TYPE_LABEL } from "@/lib/ledger-labels";
import type { AccountingPeriod, PeriodAccountBalance, PeriodTrialBalance } from "@/lib/types";
import { kstMonth, kstTime, monthsBetween, nextMonth, won } from "./format";

// 회계 기간은 한국 시간 기준 한 달이다. 거래는 effectiveAt 이 속한 달에 들어간다.

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-[3px] border-dashed border-nb-ink/50 p-3 text-sm font-semibold text-nb-ink/60">{children}</p>
  );
}

type Periods = {
  /** 고를 수 있는 달 (최신부터) */
  months: string[];
  closed: AccountingPeriod[];
  /** 지금이 속한 달 (한국 시간) */
  current: string;
  /** 처음 열 달: 다음에 마감할 끝난 달, 없으면 지난달 */
  initial: string;
};

type PeriodsLoad = { state: "loading" } | { state: "error"; message: string } | ({ state: "done" } & Periods);

/** 마감한 기간과 고를 수 있는 달. version 이 바뀌면 다시 불러온다 */
export function usePeriods(version = 0): PeriodsLoad {
  const [load, setLoad] = useState<PeriodsLoad>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    loadPeriods().then((r) => {
      if (!alive) return;
      if (!r.ok) {
        setLoad({ state: "error", message: r.message });
        return;
      }
      const { closed, firstEffectiveAt, now } = r.data;
      const current = kstMonth(now) ?? "";
      // 처음 거래의 달 ~ 다음 달 (자동 역분개는 다음 달 1일자로 기록된다)
      const starts = [current, ...(firstEffectiveAt ? [kstMonth(firstEffectiveAt) ?? current] : []), ...closed.map((p) => p.period)];
      const from = starts.reduce((a, b) => (a < b ? a : b));
      const months = monthsBetween(from, nextMonth(current)).reverse();
      const latest = closed[0]?.period;
      const next = latest ? nextMonth(latest) : months[months.length - 1];
      const previous = months[2] ?? months[months.length - 1]; // [다음 달, 이번 달, 지난달, …]
      setLoad({ state: "done", months, closed, current, initial: next && next < current ? next : (latest ?? previous) });
    });
    return () => {
      alive = false;
    };
  }, [version]);
  return load;
}

/** 기간 시산표. period·version 이 바뀌면 다시 불러온다 */
export function usePeriodTrialBalance(period: string | null, version = 0) {
  const [load, setLoad] = useState<
    { state: "loading" } | { state: "error"; message: string } | { state: "done"; data: PeriodTrialBalance }
  >({ state: "loading" });
  useEffect(() => {
    if (!period) return;
    let alive = true;
    loadPeriodTrialBalance(period).then((r) => {
      if (alive) setLoad(r.ok ? { state: "done", data: r.data } : { state: "error", message: r.message });
    });
    return () => {
      alive = false;
      setLoad({ state: "loading" });
    };
  }, [period, version]);
  return load;
}

export function PeriodSelect({
  id,
  periods,
  value,
  onChange,
}: {
  id: string;
  periods: Periods;
  value: string;
  onChange: (period: string) => void;
}) {
  const closed = new Set(periods.closed.map((p) => p.period));
  return (
    <select id={id} className="nb-field w-auto font-mono" value={value} onChange={(e) => onChange(e.target.value)}>
      {periods.months.map((m) => (
        <option key={m} value={m}>
          {m}{" "}
          {closed.has(m) ? "· 마감" : m === periods.current ? "· 이번 달" : m > periods.current ? "· 다음 달" : ""}
        </option>
      ))}
    </select>
  );
}

/** 손익 계정 (마감 분개로 0 이 되는 계정) */
export function isIncomeStatement(a: { accountType: string }): boolean {
  return a.accountType === "REVENUE" || a.accountType === "EXPENSE";
}

/**
 * 이 기간 손익: 손익 계정의 (수정 후 기말 - 기초). 앞 달이 마감되지 않았으면 기초에 앞 달 손익이 남아 있으므로
 * 엔진(backend)의 netIncome(수정 후 기말 기준)과 다를 수 있다.
 */
export function periodNetIncome(tb: PeriodTrialBalance): { period: number; carried: number } {
  let period = 0;
  let carried = 0;
  for (const a of tb.accounts.filter(isIncomeStatement)) {
    const sign = a.accountType === "REVENUE" ? 1 : -1;
    period += sign * (a.preClosingBalance - a.openingBalance);
    carried += sign * a.openingBalance;
  }
  return { period, carried };
}

type Row = Omit<PeriodAccountBalance, "accountId" | "accountCode" | "ownerType" | "ownerId"> & { key: string };

/** 회원 예치금 계정은 한 줄로 합친다 */
function rowsOf(accounts: PeriodAccountBalance[]): Row[] {
  const system = accounts.filter((a) => a.ownerType === null).map((a) => ({ ...a, key: a.accountCode }));
  const members = accounts.filter((a) => a.ownerType !== null);
  if (members.length === 0) return system;
  const sum = (pick: (a: PeriodAccountBalance) => number) => members.reduce((s, a) => s + pick(a), 0);
  return [
    ...system,
    {
      key: "members",
      accountName: `회원 예치금 (회원 ${members.length}명)`,
      accountType: members[0].accountType,
      normalBalance: members[0].normalBalance,
      openingBalance: sum((a) => a.openingBalance),
      periodDebit: sum((a) => a.periodDebit),
      periodCredit: sum((a) => a.periodCredit),
      adjustingDebit: sum((a) => a.adjustingDebit),
      adjustingCredit: sum((a) => a.adjustingCredit),
      closingDebit: sum((a) => a.closingDebit),
      closingCredit: sum((a) => a.closingCredit),
      unadjustedClosingBalance: sum((a) => a.unadjustedClosingBalance),
      preClosingBalance: sum((a) => a.preClosingBalance),
      closingBalance: sum((a) => a.closingBalance),
    },
  ];
}

/** 차변 잔액 합 = 대변 잔액 합 (기말 잔액, 정상 잔액 방향 기준) */
function balanced(accounts: PeriodAccountBalance[], pick: (a: PeriodAccountBalance) => number): boolean {
  return accounts.reduce((s, a) => s + (a.normalBalance === "DEBIT" ? pick(a) : -pick(a)), 0) === 0;
}

/**
 * 기간 마감: 달을 골라 기간 시산표를 보고 마감·마감 취소한다.
 * 마감은 끝난 달만, 오래된 달부터 차례로 할 수 있고(거래 없는 달은 건너뜀), 마감 취소는 가장 최근에 마감한 달만 된다.
 * 순서가 맞지 않으면 엔진이 409 로 거절하고, 그 메시지를 그대로 보여준다.
 */
export function PeriodClosing() {
  const [version, setVersion] = useState(0);
  const periods = usePeriods(version);
  const [selected, setSelected] = useState<string | null>(null);
  const period = selected ?? (periods.state === "done" ? periods.initial : null);
  const tb = usePeriodTrialBalance(period, version);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, setPending] = useState(false);

  if (periods.state === "loading") return <p className="text-sm font-semibold">기간을 불러오는 중…</p>;
  if (periods.state === "error") return <Notice>기간을 불러오지 못했어요. {periods.message}</Notice>;

  const latestClosed = periods.closed[0]?.period ?? null;
  const run = async (action: "close" | "reopen") => {
    if (!period) return;
    const question =
      action === "close"
        ? `${period} 을 마감할까요? 손익을 이익잉여금으로 넘기는 마감 분개를 기록하고, 이 달로는 더 기록할 수 없게 돼요.`
        : `${period} 마감을 취소할까요? 마감 분개를 역분개하고, 이 달로 다시 기록할 수 있게 돼요.`;
    if (!window.confirm(question)) return;
    setPending(true);
    const r = action === "close" ? await closeAccountingPeriod(period) : await reopenAccountingPeriod(period);
    setPending(false);
    setResult(
      r.ok
        ? { ok: true, message: action === "close" ? `${period} 마감 (당기순이익 ${won(r.data.netIncome)} 이월)` : `${period} 마감 취소` }
        : { ok: false, message: r.message },
    );
    setVersion((v) => v + 1);
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm font-semibold">
        회계 기간은 한국 시간 기준 한 달이에요. 끝난 달만, 오래된 달부터 차례로 마감할 수 있어요. 마감하면 수익·비용 잔액을
        이익잉여금으로 넘기는 마감 분개를 기록하고, 그 달로는 원장·주문 기록이 막혀요(409).
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="period-select" className="text-sm font-bold">
          기간
        </label>
        <PeriodSelect id="period-select" periods={periods} value={period ?? ""} onChange={(p) => { setSelected(p); setResult(null); }} />
        {tb.state === "done" && (
          <>
            <span className={`border-2 border-nb-ink px-2 py-0.5 text-sm font-bold ${tb.data.closed ? "bg-nb-violet" : "bg-nb-paper"}`}>
              {tb.data.closed ? "마감됨" : "열림"}
            </span>
            {!tb.data.closed && (
              <button
                type="button"
                disabled={pending || new Date(tb.data.endAt) > new Date()}
                title={new Date(tb.data.endAt) > new Date() ? "끝나지 않은 달은 마감할 수 없어요" : undefined}
                onClick={() => run("close")}
                className="nb-press bg-nb-violet px-3 py-1 text-sm font-bold disabled:opacity-50"
              >
                {pending ? "처리 중…" : "마감"}
              </button>
            )}
            {tb.data.closed && (
              <button
                type="button"
                disabled={pending || latestClosed !== period}
                title={latestClosed !== period ? `가장 최근에 마감한 달(${latestClosed})부터 취소할 수 있어요` : undefined}
                onClick={() => run("reopen")}
                className="nb-press bg-nb-orange px-3 py-1 text-sm font-bold disabled:opacity-50"
              >
                {pending ? "처리 중…" : "마감 취소"}
              </button>
            )}
          </>
        )}
      </div>
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`border-[3px] border-nb-ink px-3 py-2 text-sm font-bold ${result.ok ? "bg-nb-lime" : "bg-nb-red"}`}
        >
          {result.message}
        </p>
      )}
      {periods.closed.length > 0 && (
        <p className="text-xs font-semibold text-nb-ink/70">
          마감한 기간:{" "}
          {periods.closed.map((p) => (
            <span key={p.period} className="mr-1 font-mono">
              {p.period}
            </span>
          ))}
        </p>
      )}

      {tb.state === "loading" && <p className="text-sm font-semibold">기간 시산표를 작성하는 중…</p>}
      {tb.state === "error" && <Notice>기간 시산표를 불러오지 못했어요. {tb.message}</Notice>}
      {tb.state === "done" && <PeriodTrialBalanceTable tb={tb.data} />}
    </div>
  );
}

function PeriodTrialBalanceTable({ tb }: { tb: PeriodTrialBalance }) {
  const rows = rowsOf(tb.accounts);
  const net = periodNetIncome(tb);
  const ok = balanced(tb.accounts, (a) => a.closingBalance);
  const cell = (n: number, strong = false) => (
    <td className={`py-1.5 text-right font-mono whitespace-nowrap ${strong ? "font-bold" : ""}`}>{n ? won(n) : ""}</td>
  );
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className={`border-2 border-nb-ink px-2 py-0.5 font-bold ${ok ? "bg-nb-lime" : "bg-nb-orange"}`} role="status">
          {ok ? "균형" : "불균형"}
        </span>
        <span className="font-semibold">
          이 기간 손익 <span className="font-mono font-bold">{won(net.period)}</span>
          {tb.closed && " (이익잉여금으로 이월됨)"}
        </span>
        {net.carried !== 0 && (
          <span className="border-2 border-nb-ink bg-nb-yellow px-1 text-xs font-bold">
            앞 달 미마감 손익 {won(net.carried)} 이 기초에 남아 있어요
          </span>
        )}
        <span className="ml-auto font-mono text-xs text-nb-ink/60">
          {kstTime(tb.startAt, false)} ~ {kstTime(tb.endAt, false)} 전
          {tb.closedAt && ` · 마감 ${kstTime(tb.closedAt, false)}`}
        </span>
      </div>
      {rows.length === 0 ? (
        <Notice>이 기간에는 잔액도 거래도 없어요.</Notice>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-[3px] border-nb-ink text-xs [&_td]:px-1.5 [&_th]:px-1.5 [&_th]:whitespace-nowrap">
            <thead className="bg-nb-bg">
              <tr className="border-b-[3px] border-nb-ink">
                <th scope="col" className="py-2 text-left">계정</th>
                <th scope="col" className="py-2 text-right">기초</th>
                <th scope="col" className="py-2 text-right">기간 차변</th>
                <th scope="col" className="py-2 text-right">기간 대변</th>
                <th scope="col" className="py-2 text-right">수정 전</th>
                <th scope="col" className="py-2 text-right">수정 후</th>
                <th scope="col" className="py-2 text-right">기말 (마감 후)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const adjust = r.preClosingBalance - r.unadjustedClosingBalance;
                const close = r.closingBalance - r.preClosingBalance;
                return (
                  <tr key={r.key} className="border-b-2 border-nb-ink">
                    <th scope="row" className="py-1.5 text-left font-semibold">
                      {r.accountName}{" "}
                      <span className="font-semibold text-nb-ink/60">{ACCOUNT_TYPE_LABEL[r.accountType] ?? r.accountType}</span>
                      {adjust !== 0 && (
                        <span className="ml-1 border-2 border-nb-ink bg-nb-yellow px-1 font-mono font-bold">
                          정리 {adjust > 0 ? "+" : "−"}
                          {won(Math.abs(adjust))}
                        </span>
                      )}
                      {close !== 0 && (
                        <span className="ml-1 border-2 border-nb-ink bg-nb-violet px-1 font-mono font-bold">
                          마감 {close > 0 ? "+" : "−"}
                          {won(Math.abs(close))}
                        </span>
                      )}
                    </th>
                    {cell(r.openingBalance)}
                    {cell(r.periodDebit)}
                    {cell(r.periodCredit)}
                    {cell(r.unadjustedClosingBalance)}
                    {cell(r.preClosingBalance)}
                    {cell(r.closingBalance, true)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs font-semibold text-nb-ink/70">
        잔액은 계정의 정상 잔액 방향 기준이에요. 수정 전 = 정리·마감 분개를 뺀 기말, 수정 후 = 마감 분개 전 기말, 기말 = 다음 달 기초.
        {!tb.closed && " 마감 전 기간은 지금까지 기록된 분개로 계산해요."}
      </p>
    </div>
  );
}
