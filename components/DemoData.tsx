"use client";

import { useState } from "react";
import { createDemoData, resetAllData } from "@/app/actions";
import { kstTime } from "./format";

type Result = { ok: boolean; message: string; warning?: string };

/**
 * 데모 데이터: 생성(지난달 1일 ~ 지금, 데이터가 없을 때만)과 전체 초기화.
 * 초기화는 데모 데이터만이 아니라 직접 넣은 데이터도 모두 지우므로, 확인 칸을 체크하고 한 번 더 묻는다.
 */
export function DemoData() {
  const [pending, setPending] = useState<"create" | "reset" | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [understood, setUnderstood] = useState(false);

  const create = async () => {
    setPending("create");
    const r = await createDemoData();
    setPending(null);
    if (!r.ok) {
      setResult({ ok: false, message: r.message });
      return;
    }
    const d = r.data;
    setResult({
      ok: true,
      message: `${kstTime(d.from, false)} ~ ${kstTime(d.to, false)}: 회원 ${d.members}명, 주문 ${d.orders}건, 원장 거래 ${d.ledgerTransactions}건을 만들었어요.`,
      warning: d.failures > 0 ? `실패한 사건이 ${d.failures}건 있어요. 브라우저 콘솔을 확인하세요.` : undefined,
    });
  };

  const reset = async () => {
    if (!window.confirm("회원·주문·원장·마감 기간을 모두 지울까요? 직접 넣은 데이터도 함께 지워지고 되돌릴 수 없어요.")) return;
    setPending("reset");
    const r = await resetAllData();
    setPending(null);
    setUnderstood(false);
    setResult(r.ok ? { ok: true, message: "전체 데이터를 초기화했어요. 시스템 계정 잔액은 0 이에요." } : { ok: false, message: r.message });
  };

  return (
    <div className="flex flex-col gap-4">
      {result && (
        <div
          role={result.ok ? "status" : "alert"}
          className={`border-[3px] border-nb-ink px-3 py-2 text-sm font-bold ${result.ok ? "bg-nb-lime" : "bg-nb-red"}`}
        >
          <p>{result.message}</p>
          {result.warning && <p className="mt-1 bg-nb-orange px-1">⚠ {result.warning}</p>}
        </div>
      )}

      <section aria-labelledby="demo-create" className="border-[3px] border-nb-ink bg-nb-bg p-4">
        <h3 id="demo-create" className="mb-2 text-sm font-bold">
          데모 데이터 만들기
        </h3>
        <ul className="mb-3 list-disc pl-5 text-sm font-semibold">
          <li>지난 6주 동안, 사건이 일어난 과거 시각으로 기록해요.</li>
          <li>회원 30명, 예치금 충전과 중복 충전의 역분개, 주문 130건(취소·배송·구매확정·반품 포함).</li>
          <li>PG 정산 입금은 결제완료 직후, 정산 회수는 카드·휴대폰 결제 후 취소 때 함께 기록돼요.</li>
          <li>지난달 말 결산 정리 분개 3건(미지급비용·미수수익은 이번 달 1일 자동 역분개)도 넣어요.</li>
          <li>기간 마감은 하지 않아요. 지난달은 시산표 · 마감 버튼에서 바로 마감해 볼 수 있어요.</li>
          <li>데이터가 하나라도 있으면 만들 수 없어요(409). 먼저 초기화하세요.</li>
        </ul>
        <button
          type="button"
          disabled={pending !== null}
          onClick={create}
          className="nb-press w-full bg-nb-lime px-4 py-2.5 font-display text-lg disabled:opacity-50"
        >
          {pending === "create" ? "만드는 중…" : "데모 데이터 만들기"}
        </button>
      </section>

      <section aria-labelledby="demo-reset" className="border-[3px] border-nb-ink bg-nb-bg p-4">
        <h3 id="demo-reset" className="mb-2 text-sm font-bold">
          전체 초기화
        </h3>
        <p className="mb-3 text-sm font-semibold">
          회원, 주문·이력, 원장 거래·분개, 회원 예치금 계정, 마감 기간을 모두 지우고 시스템 계정 잔액을 0 으로 되돌려요. 데모 데이터만이
          아니라 <strong>직접 넣은 데이터도 함께 지워져요.</strong> 이 브라우저에 저장된 데이터만 지워져요.
        </p>
        <label className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)}
            className="h-4 w-4 accent-nb-ink"
          />
          모든 데이터가 지워지고 되돌릴 수 없다는 걸 확인했어요
        </label>
        <button
          type="button"
          disabled={pending !== null || !understood}
          onClick={reset}
          className="nb-press w-full bg-nb-red px-4 py-2.5 font-display text-lg disabled:opacity-50"
        >
          {pending === "reset" ? "지우는 중…" : "전체 초기화"}
        </button>
      </section>
    </div>
  );
}
