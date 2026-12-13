"use client";

import { useEffect, useState } from "react";
import { loadAdjustments, loadTrialBalance } from "@/app/actions";
import { adjustmentLabel } from "@/lib/ledger-labels";
import type { LedgerAccount, LedgerTransaction } from "@/lib/types";
import { won } from "./format";
import { AdjustmentForm } from "./forms";

/** "2026-12-11T07:56:44.639Z" → "2026-12-11 07:56" (서버 시각 그대로, UTC) */
function minute(value: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return m ? `${m[1]} ${m[2]}` : value;
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-[3px] border-dashed border-nb-ink/50 p-3 text-sm font-semibold text-nb-ink/60">{children}</p>
  );
}

type AdjustLoad =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "done"; entries: LedgerTransaction[]; receivables: number; allowance: number };

/** 결산 정리 분개: 기록 폼과 지금까지 기록한 정리 분개 */
export function AdjustingEntries() {
  const [load, setLoad] = useState<AdjustLoad>({ state: "loading" });
  const [version, setVersion] = useState(0); // 기록하면 목록을 다시 불러온다
  const [notice, setNotice] = useState<string | null>(null);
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
        수정 전 시산표에 빠진 발생주의 항목과 가치 변동을 결산 때 추가로 기록해요. 기록한 분개는 지울 수 없으니, 잘못 넣었으면 반대 종류로 상쇄하세요.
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
        <AdjustmentForm
          onDone={(message) => {
            setNotice(message);
            setVersion((v) => v + 1);
          }}
        />
      </section>

      <h3 className="text-sm font-bold">기록한 정리 분개 {load.state === "done" ? `(${load.entries.length})` : ""}</h3>
      {load.state === "loading" && <p className="text-sm font-semibold">불러오는 중…</p>}
      {load.state === "error" && <Notice>불러오지 못했어요. {load.message}</Notice>}
      {load.state === "done" &&
        (load.entries.length === 0 ? (
          <Notice>아직 기록한 정리 분개가 없어요.</Notice>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-[3px] border-nb-ink text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
              <thead className="bg-nb-bg">
                <tr className="border-b-[3px] border-nb-ink text-left">
                  <th scope="col" className="py-2">기록 시각 (UTC)</th>
                  <th scope="col" className="py-2">종류</th>
                  <th scope="col" className="py-2">차변 / 대변</th>
                  <th scope="col" className="py-2 text-right">금액</th>
                  <th scope="col" className="py-2">메모</th>
                </tr>
              </thead>
              <tbody>
                {load.entries.map((t) => {
                  const debit = t.entries.find((e) => e.direction === "DEBIT");
                  const credit = t.entries.find((e) => e.direction === "CREDIT");
                  return (
                    <tr key={t.transactionId} className="border-b-2 border-nb-ink">
                      <td className="py-1.5 font-mono text-xs whitespace-nowrap">{minute(t.recordedAt)}</td>
                      <td className="py-1.5 font-semibold whitespace-nowrap">{adjustmentLabel(t.referenceId)}</td>
                      <td className="py-1.5">
                        {debit?.accountName} / {credit?.accountName}
                      </td>
                      <td className="py-1.5 text-right font-mono whitespace-nowrap">{won(debit?.amount ?? 0)}</td>
                      <td className="py-1.5">{t.memo ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}

type StatementLoad = { state: "loading" } | { state: "error"; message: string } | { state: "done"; accounts: LedgerAccount[] };

type Line = { key: string; name: string; amount: number; contra?: boolean };

/**
 * 재무제표 (수정 후 시산표 기준). 손익계산서: 수익 - 비용 = 당기순이익.
 * 재무상태표: 자산(차감 계정은 뺌) = 부채 + 자본(이익잉여금 + 당기순이익). 회원 예치금은 한 줄로 합친다.
 * 마감 분개를 하지 않으므로 당기순이익은 여기서 계산해서만 자본에 더한다.
 */
export function FinancialStatements() {
  const [load, setLoad] = useState<StatementLoad>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    loadTrialBalance(true).then((r) => {
      if (alive) setLoad(r.ok ? { state: "done", accounts: r.accounts } : { state: "error", message: r.message });
    });
    return () => {
      alive = false;
    };
  }, []);

  if (load.state === "loading") return <p className="text-sm font-semibold">재무제표를 작성하는 중…</p>;
  if (load.state === "error") return <Notice>잔액을 불러오지 못했어요. {load.message}</Notice>;

  const system = load.accounts.filter((a) => a.ownerType === null);
  const members = load.accounts.filter((a) => a.ownerType !== null);
  const lines = (type: string): Line[] =>
    system
      .filter((a) => a.accountType === type && a.balance !== 0)
      .map((a) => ({
        key: a.accountCode,
        name: a.accountName,
        // 정상 잔액이 반대쪽인 계정(대손충당금)은 차감 계정이다
        amount: a.balance,
        contra: (type === "ASSET" || type === "EXPENSE") === (a.normalBalance === "CREDIT"),
      }));
  const sum = (items: Line[]) => items.reduce((s, l) => s + (l.contra ? -l.amount : l.amount), 0);

  const revenues = lines("REVENUE");
  const expenses = lines("EXPENSE");
  const netIncome = sum(revenues) - sum(expenses);

  const assets = lines("ASSET");
  const memberDeposits = members.reduce((s, a) => s + a.balance, 0);
  const liabilities = [
    ...lines("LIABILITY"),
    ...(memberDeposits ? [{ key: "members", name: `회원 예치금 (회원 ${members.length}명)`, amount: memberDeposits }] : []),
  ];
  const equity = [...lines("EQUITY"), { key: "net-income", name: "당기순이익", amount: netIncome }];
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity);
  const balanced = totalAssets === totalLiabilities + totalEquity;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm font-semibold">수정 후 시산표 기준이에요. 결산 기간 없이 처음부터 지금까지 전체를 한 기간으로 봐요.</p>
      <div className="grid gap-5 lg:grid-cols-2">
        <Statement title="손익계산서">
          <Group title="수익" items={revenues} />
          <Group title="비용" items={expenses} />
          <Total label="당기순이익" amount={netIncome} />
        </Statement>
        <Statement
          title="재무상태표"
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
