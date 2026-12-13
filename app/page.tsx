import { ClosingToolbar } from "@/components/ClosingToolbar";
import { DemoControls, LocalBoard } from "@/components/LocalBoard";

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
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="text-xs font-semibold text-nb-ink/70">
              서버 없이 이 브라우저에만 저장돼요. 마음껏 바꿔 보고, 언제든 처음으로 되돌릴 수 있어요.
            </p>
            <DemoControls />
          </div>
        </div>
        <ClosingToolbar />
      </header>

      <LocalBoard />
    </main>
  );
}
