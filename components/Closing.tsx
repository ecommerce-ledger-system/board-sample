"use client";

import { useEffect, useState } from "react";
import { loadAdjustments } from "@/app/actions";
import { adjustmentLabel } from "@/lib/ledger-labels";
import type { LedgerTransaction, PeriodAccountBalance, PeriodTrialBalance } from "@/lib/types";
import { kstTime, won } from "./format";
import { AdjustmentForm, ReverseButton } from "./forms";
import { PeriodSelect, periodNetIncome, usePeriods, usePeriodTrialBalance } from "./Periods";

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-[3px] border-dashed border-nb-ink/50 p-3 text-sm font-semibold text-nb-ink/60">{children}</p>
  );
}

type AdjustLoad =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "done"; entries: LedgerTransaction[]; reversals: LedgerTransaction[]; receivables: number; allowance: number };

/**
 * 정리 분개를 넣을 수 있는 달 (최신부터): 이번 달까지, 가장 최근에 마감한 달 뒤.
 * 마감한 달과 그 이전 달로는 엔진이 기록을 막는다(409).
 */
function adjustableMonths(periods: { months: string[]; closed: { period: string }[]; current: string }): string[] {
  const latestClosed = periods.closed[0]?.period ?? "";
  return periods.months.filter((m) => m <= periods.current && m > latestClosed);
}

/** 결산 정리 분개: 결산할 달을 고르는 기록 폼과 지금까지 기록한 정리 분개 */
export function AdjustingEntries() {
  const [load, setLoad] = useState<AdjustLoad>({ state: "loading" });
  const [version, setVersion] = useState(0); // 기록하면 목록을 다시 불러온다
  const [notice, setNotice] = useState<string | null>(null);
  const periods = usePeriods();
  const months = periods.state === "done" ? adjustableMonths(periods) : [];
  // 기본은 다음에 마감할 달 (시산표 · 마감 패널과 같은 달)
  const defaultMonth = periods.state === "done" && months.includes(periods.initial) ? periods.initial : months[0];
  useEffect(() => {
    let alive = true;
    loadAdjustments().then((r) => {
      if (alive) setLoad(r.ok ? { state: "done", ...r } : { state: "error", message: r.message });
    });
    return () => {
      alive = false;
    };
  }, [version]);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm font-semibold">
        수정 전 시산표에 빠진 발생주의 항목과 가치 변동을 결산 때 추가로 기록해요. 결산할 달을 고르면 지난 달은 그 달 말일
        23:59:59(한국 시간), 이번 달은 지금 시각으로 기록돼 그 달 결산에 들어가요. 기록한 분개는 지울 수 없으니, 잘못 넣었으면
        목록에서 역분개하세요.
      </p>
      {load.state === "done" && (
        <p className="border-[3px] border-nb-ink bg-nb-bg px-3 py-2 text-sm font-semibold">
          미수금(카드·계좌이체·휴대폰) 잔액 <span className="font-mono font-bold">{won(load.receivables)}</span> · 설정된 대손충당금{" "}
          <span className="font-mono font-bold">{won(load.allowance)}</span>
        </p>
      )}
      <section aria-labelledby="adjust-form" className="border-[3px] border-nb-ink bg-nb-bg p-4">
        <h3 id="adjust-form" className="mb-3 text-sm font-bold">
          정리 분개 기록
        </h3>
        {notice && (
          <p role="status" className="mb-3 border-[3px] border-nb-ink bg-nb-lime px-3 py-2 text-sm font-bold">
            {notice}
          </p>
        )}
        {periods.state === "loading" && <p className="text-sm font-semibold">기간을 불러오는 중…</p>}
        {periods.state === "error" && <Notice>기간을 불러오지 못했어요. {periods.message}</Notice>}
        {periods.state === "done" &&
          (defaultMonth ? (
            <AdjustmentForm
              months={months}
              current={periods.current}
              defaultMonth={defaultMonth}
              onDone={(message) => {
                setNotice(message);
                setVersion((v) => v + 1);
              }}
            />
          ) : (
            <Notice>정리 분개를 넣을 수 있는 열린 달이 없어요.</Notice>
          ))}
      </section>

      <h3 className="text-sm font-bold">
        기록한 정리 분개 {load.state === "done" ? `(${load.entries.length}, 역분개 ${load.reversals.length})` : ""}
      </h3>
      {load.state === "loading" && <p className="text-sm font-semibold">불러오는 중…</p>}
      {load.state === "error" && <Notice>불러오지 못했어요. {load.message}</Notice>}
      {load.state === "done" &&
        (load.entries.length === 0 ? (
          <Notice>아직 기록한 정리 분개가 없어요.</Notice>
        ) : (
          <AdjustmentTable
            entries={load.entries}
            reversals={load.reversals}
            onReversed={(message) => {
              setNotice(message);
              setVersion((v) => v + 1);
            }}
          />
        ))}
    </div>
  );
}

/**
 * 정리 분개와 그 역분개를 기준 시각 최신순으로 한 표에 보여준다.
 * 아직 되돌리지 않은 정리 분개에는 역분개 버튼이 붙는다.
 */
function AdjustmentTable({
  entries,
  reversals,
  onReversed,
}: {
  entries: LedgerTransaction[];
  reversals: LedgerTransaction[];
  onReversed: (message: string) => void;
}) {
  const reversalOf = new Map(reversals.map((r) => [r.reversalOf, r]));
  const byId = new Map(entries.map((t) => [t.transactionId, t]));
  const rows = [...entries, ...reversals].sort(
    (a, b) => b.effectiveAt.localeCompare(a.effectiveAt) || b.transactionId - a.transactionId,
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-[3px] border-nb-ink text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
        <thead className="bg-nb-bg">
          <tr className="border-b-[3px] border-nb-ink text-left">
            <th scope="col" className="py-2">기준 시각</th>
            <th scope="col" className="py-2">종류</th>
            <th scope="col" className="py-2">차변 / 대변</th>
            <th scope="col" className="py-2 text-right">금액</th>
            <th scope="col" className="py-2">메모</th>
            <th scope="col" className="py-2 text-right">역분개</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const debit = t.entries.find((e) => e.direction === "DEBIT");
            const credit = t.entries.find((e) => e.direction === "CREDIT");
            const original = t.reversalOf !== null ? byId.get(t.reversalOf) : undefined;
            const reversedBy = reversalOf.get(t.transactionId);
            return (
              <tr key={t.transactionId} className={`border-b-2 border-nb-ink ${original ? "bg-nb-bg/60" : ""}`}>
                <td className="py-1.5 font-mono text-xs whitespace-nowrap">{kstTime(t.effectiveAt, false)}</td>
                <td className="py-1.5 font-semibold whitespace-nowrap">
                  {original ? `↩ ${adjustmentLabel(original)} 역분개` : adjustmentLabel(t)}
                  <span className="ml-1 font-mono text-xs text-nb-ink/60">#{t.transactionId}</span>
                </td>
                <td className="py-1.5">
                  {debit?.accountName} / {credit?.accountName}
                </td>
                <td className="py-1.5 text-right font-mono whitespace-nowrap">{won(debit?.amount ?? 0)}</td>
                <td className="py-1.5">{t.memo ?? ""}</td>
                <td className="py-1.5 text-right">
                  {original ? (
                    <span className="font-mono text-xs">#{original.transactionId} 되돌림</span>
                  ) : reversedBy ? (
                    <span className="font-mono text-xs">#{reversedBy.transactionId} 로 되돌림</span>
                  ) : (
                    <ReverseButton transactionId={t.transactionId} onDone={onReversed} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type Line = { key: string; name: string; amount: number; contra?: boolean };

/** 정상 잔액이 그 종류의 반대쪽인 계정(대손충당금 등)은 차감 계정이다 */
function isContra(a: PeriodAccountBalance): boolean {
  const debitSide = a.accountType === "ASSET" || a.accountType === "EXPENSE";
  return debitSide === (a.normalBalance === "CREDIT");
}

/**
 * 재무제표 (기간 시산표 기준).
 * 손익계산서: 이 기간 손익 = 손익 계정의 (수정 후 기말 - 기초). 마감한 달도 마감 분개 전 잔액으로 본다.
 * 재무상태표: 그 달 말 기말 잔액. 자산(차감 계정은 뺌) = 부채 + 자본. 마감한 달은 손익이 이미 이익잉여금에 들어 있고,
 * 마감 전 달은 이 기간 손익과 앞 달 미마감 손익을 자본에 따로 더한다. 회원 예치금은 한 줄로 합친다.
 */
export function FinancialStatements() {
  const periods = usePeriods();
  const [selected, setSelected] = useState<string | null>(null);
  const period = selected ?? (periods.state === "done" ? periods.current : null);
  const tb = usePeriodTrialBalance(period);

  if (periods.state === "loading") return <p className="text-sm font-semibold">기간을 불러오는 중…</p>;
  if (periods.state === "error") return <Notice>기간을 불러오지 못했어요. {periods.message}</Notice>;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="statement-period" className="text-sm font-bold">
          기간
        </label>
        <PeriodSelect id="statement-period" periods={periods} value={period ?? ""} onChange={setSelected} />
        {tb.state === "done" && (
          <span className="text-sm font-semibold text-nb-ink/70">
            {tb.data.closed ? "마감한 기간이에요." : "마감 전이라 지금까지 기록된 분개로 계산해요."}
          </span>
        )}
      </div>
      {tb.state === "loading" && <p className="text-sm font-semibold">재무제표를 작성하는 중…</p>}
      {tb.state === "error" && <Notice>기간 시산표를 불러오지 못했어요. {tb.message}</Notice>}
      {tb.state === "done" && <Statements tb={tb.data} />}
    </div>
  );
}

function Statements({ tb }: { tb: PeriodTrialBalance }) {
  const system = tb.accounts.filter((a) => a.ownerType === null);
  const members = tb.accounts.filter((a) => a.ownerType !== null);
  const lines = (type: string, pick: (a: PeriodAccountBalance) => number): Line[] =>
    system
      .filter((a) => a.accountType === type && pick(a) !== 0)
      .map((a) => ({ key: a.accountCode, name: a.accountName, amount: pick(a), contra: isContra(a) }));
  const sum = (items: Line[]) => items.reduce((s, l) => s + (l.contra ? -l.amount : l.amount), 0);

  // 손익계산서: 이 기간 몫만
  const periodAmount = (a: PeriodAccountBalance) => a.preClosingBalance - a.openingBalance;
  const revenues = lines("REVENUE", periodAmount);
  const expenses = lines("EXPENSE", periodAmount);
  const { period: netIncome, carried } = periodNetIncome(tb);

  // 재무상태표: 그 달 말 기말
  const assets = lines("ASSET", (a) => a.closingBalance);
  const memberDeposits = members.reduce((s, a) => s + a.closingBalance, 0);
  const liabilities = [
    ...lines("LIABILITY", (a) => a.closingBalance),
    ...(memberDeposits ? [{ key: "members", name: `회원 예치금 (회원 ${members.length}명)`, amount: memberDeposits }] : []),
  ];
  const equity = [
    ...lines("EQUITY", (a) => a.closingBalance),
    // 마감한 달은 손익 계정이 0 (이익잉여금에 이월됨). 마감 전이면 아직 손익 계정에 있는 손익을 더한다
    ...(!tb.closed && carried !== 0 ? [{ key: "carried", name: "앞 달 미마감 손익", amount: carried }] : []),
    ...(!tb.closed ? [{ key: "net-income", name: "당기순이익", amount: netIncome }] : []),
  ];
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity);
  const balanced = totalAssets === totalLiabilities + totalEquity;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Statement title={`손익계산서 · ${tb.period}`}>
        <Group title="수익" items={revenues} />
        <Group title="비용" items={expenses} />
        <Total label="당기순이익" amount={netIncome} />
        {tb.closed && <p className="text-xs font-semibold text-nb-ink/70">마감 분개로 이익잉여금에 이월됐어요.</p>}
      </Statement>
      <Statement
        title={`재무상태표 · ${tb.period} 말`}
        badge={
          <span className={`border-2 border-nb-ink px-2 py-0.5 text-xs font-bold ${balanced ? "bg-nb-lime" : "bg-nb-orange"}`} role="status">
            {balanced ? "자산 = 부채 + 자본" : "불일치"}
          </span>
        }
      >
        <Group title="자산" items={assets} total={totalAssets} />
        <Group title="부채" items={liabilities} total={totalLiabilities} />
        <Group title="자본" items={equity} total={totalEquity} />
        <Total label="부채와 자본 합계" amount={totalLiabilities + totalEquity} />
      </Statement>
    </div>
  );
}

function Statement({ title, badge, children }: { title: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="border-[3px] border-nb-ink">
      <h3 className="flex items-center justify-between border-b-[3px] border-nb-ink bg-nb-bg px-3 py-2 font-display text-lg">
        {title}
        {badge}
      </h3>
      <div className="flex flex-col gap-3 p-3">{children}</div>
    </section>
  );
}

function Group({ title, items, total }: { title: string; items: Line[]; total?: number }) {
  const shown = total ?? items.reduce((s, l) => s + (l.contra ? -l.amount : l.amount), 0);
  return (
    <div>
      <p className="flex justify-between border-b-2 border-nb-ink text-sm font-bold">
        <span>{title}</span>
        <span className="font-mono">{won(shown)}</span>
      </p>
      {items.length === 0 ? (
        <p className="py-1 text-sm text-nb-ink/60">없음</p>
      ) : (
        <ul className="text-sm">
          {items.map((l) => (
            <li key={l.key} className="flex justify-between py-0.5 pl-3">
              <span>{l.contra ? `(차감) ${l.name}` : l.name}</span>
              <span className="font-mono">{l.contra ? `(${won(l.amount)})` : won(l.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Total({ label, amount }: { label: string; amount: number }) {
  return (
    <p className="flex justify-between border-t-[3px] border-nb-ink pt-2 font-bold">
      <span>{label}</span>
      <span className="font-mono">{won(amount)}</span>
    </p>
  );
}
