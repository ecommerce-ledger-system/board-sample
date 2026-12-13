"use client";

import { useEffect, useState } from "react";
import { loadTrialBalance } from "@/app/actions";
import { ACCOUNT_TYPE_LABEL } from "@/lib/ledger-labels";
import { AdjustingEntries, FinancialStatements } from "./Closing";
import { HowTo } from "./HowTo";
import type { LedgerAccount } from "@/lib/types";
import { won } from "./format";
import { Modal } from "./Modal";

type Panel = "howto" | "before" | "adjust" | "after" | "statements";

const BUTTONS: { panel: Panel; label: string; title: string; color: string }[] = [
  { panel: "howto", label: "How to", title: "How to · 보드 사용법", color: "bg-nb-paper" },
  { panel: "before", label: "시산표 작성", title: "수정 전 합계잔액시산표", color: "bg-nb-lime" },
  { panel: "adjust", label: "결산 정리 분개", title: "결산 정리 분개", color: "bg-nb-yellow" },
  { panel: "after", label: "수정 후 시산표 작성", title: "수정 후 합계잔액시산표", color: "bg-nb-blue" },
  { panel: "statements", label: "재무제표 작성", title: "재무제표", color: "bg-nb-violet" },
];

/**
 * 보드 제목 오른쪽 버튼: How to(사용법) 와 결산 버튼(수정 전 시산표 → 결산 정리 분개 → 수정 후 시산표 → 재무제표).
 * 모달은 열 때마다 본문을 새로 그리므로 매번 최신 잔액을 불러온다.
 */
export function ClosingToolbar() {
  const [open, setOpen] = useState<Panel | null>(null);
  const current = BUTTONS.find((b) => b.panel === open);
  return (
    <div className="flex flex-wrap gap-2">
      {BUTTONS.map((b) => (
        <button key={b.panel} type="button" onClick={() => setOpen(b.panel)} className={`nb-press px-4 py-2 font-bold ${b.color}`}>
          {b.label}
        </button>
      ))}
      <Modal
        open={open !== null}
        onClose={() => setOpen(null)}
        title={current?.title ?? ""}
        color={current?.color ?? "bg-nb-lime"}
        wide
      >
        {open === "howto" && <HowTo />}
        {open === "before" && <TrialBalance adjusted={false} />}
        {open === "adjust" && <AdjustingEntries />}
        {open === "after" && <TrialBalance adjusted />}
        {open === "statements" && <FinancialStatements />}
      </Modal>
    </div>
  );
}

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "done"; accounts: LedgerAccount[]; before: LedgerAccount[] | null; at: string };

/** "2026-12-11T07:56:44.639Z" → "2026-12-11 07:56:44 UTC" (다른 화면처럼 서버 시각 그대로) */
function utc(value: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(value);
  return m ? `${m[1]} ${m[2]} UTC` : value;
}

/**
 * 합계잔액시산표: 계정별 차변·대변 합계와 잔액.
 * 수정 전(adjusted=false)은 결산 정리 분개를 뺀 잔액, 수정 후는 지금 잔액(ledger_balances)이다.
 * 잔액은 합계가 큰 쪽에 적는다. 차변 합계 = 대변 합계, 차변 잔액 = 대변 잔액이면 균형.
 */
function TrialBalance({ adjusted }: { adjusted: boolean }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    loadTrialBalance(adjusted).then((r) => {
      if (alive) {
        setLoad(r.ok ? { state: "done", accounts: r.accounts, before: r.before, at: r.at } : { state: "error", message: r.message });
      }
    });
    return () => {
      alive = false;
    };
  }, [adjusted]);

  if (load.state === "loading") return <p className="text-sm font-semibold">시산표를 작성하는 중…</p>;
  if (load.state === "error") {
    return (
      <p className="border-[3px] border-dashed border-nb-ink/50 p-3 text-sm font-semibold text-nb-ink/60">
        잔액을 불러오지 못했어요. {load.message}
      </p>
    );
  }

  const rows = load.accounts.map((a) => ({
    ...a,
    debitBalance: Math.max(a.debitTotal - a.creditTotal, 0),
    creditBalance: Math.max(a.creditTotal - a.debitTotal, 0),
  }));
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((sum, r) => sum + pick(r), 0);
  const debitTotal = total((r) => r.debitTotal);
  const creditTotal = total((r) => r.creditTotal);
  const debitBalance = total((r) => r.debitBalance);
  const creditBalance = total((r) => r.creditBalance);
  const balanced = debitTotal === creditTotal && debitBalance === creditBalance;
  // 수정 후 시산표: 정리 분개로 잔액이 바뀐 계정 (수정 전 잔액과의 차이)
  const beforeBalance = new Map(load.before?.map((a) => [a.accountId, a.balance]));
  const changeOf = (r: LedgerAccount) => (load.before ? r.balance - (beforeBalance.get(r.accountId) ?? 0) : 0);
  const changedCount = rows.filter((r) => changeOf(r) !== 0).length;

  // 회계 등식: 자산 + 비용 = 부채 + 자본 + 수익 (정상 잔액 방향 기준 잔액)
  const byType = (type: string) => rows.filter((r) => r.accountType === type).reduce((sum, r) => sum + r.balance, 0);
  const equation = [
    { type: "ASSET", side: "DEBIT" },
    { type: "EXPENSE", side: "DEBIT" },
    { type: "LIABILITY", side: "CREDIT" },
    { type: "EQUITY", side: "CREDIT" },
    { type: "REVENUE", side: "CREDIT" },
  ].map((t) => ({ ...t, amount: byType(t.type) }));
  const cell = (n: number, strong = false) => (
    <td className={`py-1.5 text-right font-mono whitespace-nowrap ${strong ? "font-bold" : ""}`}>{n ? won(n) : ""}</td>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span
          className={`border-2 border-nb-ink px-2 py-0.5 font-bold ${balanced ? "bg-nb-lime" : "bg-nb-orange"}`}
          role="status"
        >
          {balanced ? "균형" : "불균형"}
        </span>
        <span className="font-semibold">계정 {rows.length}개</span>
        <span className="font-semibold text-nb-ink/70">
          {adjusted
            ? load.before
              ? `결산 정리 분개로 바뀐 계정 ${changedCount}개`
              : ""
            : "결산 정리 분개 반영 전"}
        </span>
        <span className="ml-auto font-mono text-xs text-nb-ink/60">기준 {utc(load.at)}</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-[3px] border-nb-ink text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
          <thead className="bg-nb-bg">
            <tr className="border-b-[3px] border-nb-ink">
              <th scope="col" className="py-2 text-right">
                차변 잔액
              </th>
              <th scope="col" className="py-2 text-right">
                차변 합계
              </th>
              <th scope="col" className="py-2 text-center">
                계정
              </th>
              <th scope="col" className="py-2 text-right">
                대변 합계
              </th>
              <th scope="col" className="py-2 text-right">
                대변 잔액
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.accountId} className="border-b-2 border-nb-ink">
                {cell(r.debitBalance, true)}
                {cell(r.debitTotal)}
                <th scope="row" className="py-1.5 text-left font-semibold">
                  {r.accountName}{" "}
                  <span className="text-xs font-semibold text-nb-ink/60">
                    {ACCOUNT_TYPE_LABEL[r.accountType] ?? r.accountType}
                  </span>
                  {changeOf(r) !== 0 && (
                    <span className="ml-1 border-2 border-nb-ink bg-nb-yellow px-1 font-mono text-xs font-bold">
                      정리 {changeOf(r) > 0 ? "+" : "−"}
                      {won(Math.abs(changeOf(r)))}
                    </span>
                  )}
                </th>
                {cell(r.creditTotal)}
                {cell(r.creditBalance, true)}
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-nb-bg font-bold">
            <tr>
              <td className="py-2 text-right font-mono whitespace-nowrap">{won(debitBalance)}</td>
              <td className="py-2 text-right font-mono whitespace-nowrap">{won(debitTotal)}</td>
              <th scope="row" className="py-2 text-center">
                합계
              </th>
              <td className="py-2 text-right font-mono whitespace-nowrap">{won(creditTotal)}</td>
              <td className="py-2 text-right font-mono whitespace-nowrap">{won(creditBalance)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="mt-3 text-sm font-semibold">
        {equation
          .filter((t) => t.side === "DEBIT")
          .map((t) => `${ACCOUNT_TYPE_LABEL[t.type]} ${won(t.amount)}`)
          .join(" + ")}
        {" = "}
        {equation
          .filter((t) => t.side === "CREDIT")
          .map((t) => `${ACCOUNT_TYPE_LABEL[t.type]} ${won(t.amount)}`)
          .join(" + ")}
      </p>
    </div>
  );
}
