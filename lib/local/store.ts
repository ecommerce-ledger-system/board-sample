// 브라우저 안의 저장소. 방문자마다 자기 데이터를 갖고(localStorage), 처음 열면 데모 데이터로 채운다.
// 쓰기는 복사본에 적용해서 성공할 때만 바꿔 끼운다: 예치금 부족 같은 실패는 주문·이력·원장을 함께 되돌린다
// (backend 의 한 트랜잭션과 같은 효과).

import type { DemoDataResult } from "@/lib/types";
import { ApiError, createDb, hasData, type Db } from "./engine";
import { seedDb } from "./seed";

// 저장 모양이 바뀌면 키를 올린다 (v2: 회계 기간·역분개). 예전 키의 데이터는 읽지 않고 새로 채운다
const STORAGE_KEY = "ledger-board-sample/v2";

let db: Db | null = null;
let version = 0;
const listeners = new Set<() => void>();

const nowIso = () => new Date().toISOString();

function load(): Db {
  if (db) return db;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Db;
      if (parsed?.version === 2) return (db = parsed);
    }
  } catch {
    // 깨졌거나 읽을 수 없으면 새로 채운다
  }
  db = seedDb(new Date()).db;
  persist();
  return db;
}

function persist() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // 저장 공간이 없거나 막혀 있으면 이번 방문 동안만 메모리에 둔다
  }
}

function emit() {
  version++;
  for (const l of listeners) l();
}

/** 저장소가 바뀌면 부른다. 다른 탭에서 바뀌어도 다시 읽는다 */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    db = null;
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** 바뀔 때마다 올라가는 번호 (스냅샷 캐시 키) */
export function getVersion(): number {
  load();
  return version;
}

export function read<T>(fn: (db: Db) => T): T {
  return fn(load());
}

/** 복사본에 적용하고, 성공하면 저장하고 알린다. 실패하면 아무것도 바뀌지 않는다 */
export function write<T>(fn: (draft: Db, now: string) => T): T {
  const draft = structuredClone(load());
  const result = fn(draft, nowIso());
  db = draft;
  persist();
  emit();
  return result;
}

/** 전체 초기화: 시스템 계정만 남긴다 */
export function clearAll() {
  db = createDb(nowIso());
  persist();
  emit();
}

/** 데모 데이터 만들기 (데모 데이터 패널). backend 처럼 데이터가 하나라도 있으면 409 */
export function seedIntoEmpty(): DemoDataResult {
  if (hasData(load())) {
    throw new ApiError(409, "이미 데이터가 있어 데모 데이터를 만들 수 없습니다. 전체 초기화로 먼저 지우세요.");
  }
  const seeded = seedDb(new Date());
  db = seeded.db;
  persist();
  emit();
  return seeded.result;
}
