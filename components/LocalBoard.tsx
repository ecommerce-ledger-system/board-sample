"use client";

import { useMemo, useSyncExternalStore } from "react";
import { getBoardData } from "@/lib/api";
import { getVersion, subscribe } from "@/lib/local/store";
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
