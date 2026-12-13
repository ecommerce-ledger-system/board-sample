"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { getBoardData } from "@/lib/api";
import { clearAll, getVersion, resetDemo, subscribe } from "@/lib/local/store";
import { BoardSkeleton } from "./BoardStates";
import { KanbanBoard } from "./KanbanBoard";

/**
 * 보드 본체. 데이터는 이 브라우저의 저장소(localStorage)에서 읽고, 바뀌면 다시 그린다.
 * 서버 렌더링 때는 저장소가 없으므로 뼈대만 그린다.
 */
export function LocalBoard() {
  const version = useSyncExternalStore(subscribe, getVersion, () => -1);
  const data = useMemo(() => (version < 0 ? null : getBoardData()), [version]);
  if (!data) return <BoardSkeleton />;
  return <KanbanBoard data={data} />;
}

/** 데모 데이터 되돌리기 / 비우기 */
export function DemoControls() {
  const [busy, setBusy] = useState(false);
  const run = (message: string, fn: () => void) => {
    if (!window.confirm(message)) return;
    setBusy(true);
    fn();
    setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
      <button
        type="button"
        disabled={busy}
        onClick={() => run("이 브라우저에 저장된 데이터를 지우고 데모 데이터로 다시 채울까요?", resetDemo)}
        className="nb-press bg-nb-paper px-2 py-1"
      >
        데모 데이터 다시 채우기
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => run("이 브라우저에 저장된 데이터를 모두 지우고 빈 보드로 시작할까요?", clearAll)}
        className="nb-press bg-nb-paper px-2 py-1"
      >
        빈 보드로 시작
      </button>
    </div>
  );
}
