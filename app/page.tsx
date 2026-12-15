import { ClosingToolbar } from "@/components/ClosingToolbar";
import { LocalBoard } from "@/components/LocalBoard";

export default function Page() {
  return (
    <main className="mx-auto flex w-full max-w-[1800px] flex-col gap-6 px-4 py-6 md:px-8 md:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="inline-block -rotate-1 border-[3px] border-nb-ink bg-nb-lime px-2 py-0.5 font-mono text-xs font-bold uppercase shadow-nb-sm">
            live demo · 브라우저에서만 동작
          </p>
          <h1 className="mt-3 font-display text-4xl leading-none tracking-tight md:text-6xl">LEDGER BOARD</h1>
          <p className="mt-2 font-semibold">
            회원 · 주문 · 주문 이력 · 복식부기 원장을 한눈에. 칸 이름 옆 + 로 데이터를 추가하고, 카드를 눌러 보세요.
          </p>        </div>
        <ClosingToolbar />
      </header>

      <LocalBoard />
    </main>
  );
}
