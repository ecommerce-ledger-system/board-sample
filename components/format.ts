export function won(n: number): string {
  return `${n.toLocaleString("ko-KR")}원`;
}

const KST_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * 서버 시각 문자열 → Date. backend 는 Instant("…Z")로 주지만, 시간대가 없는 값이 와도
 * 실행 환경(서버·브라우저)의 시간대에 따라 달라지지 않게 UTC 로 읽는다. 읽을 수 없으면 null.
 */
function parseServerTime(value: string): Date | null {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(value);
  const date = new Date(hasZone || !value.includes("T") ? value : `${value}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * 서버 시각 → 한국 시간 "2026-12-01 00:00:00 KST". 보드의 모든 시각은 한국 시간으로 보여준다.
 * 시간대가 고정이라 서버·클라이언트 결과가 같다. 읽을 수 없으면 그대로 돌려준다.
 */
export function kstTime(value: string, withSeconds = true): string {
  const date = parseServerTime(value);
  if (!date) return value;
  const p = Object.fromEntries(KST_PARTS.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}${withSeconds ? `:${p.second}` : ""} KST`;
}

/** 서버 시각 → 한국 시간 "12-01 00:00" (칸 카드·표용 짧은 형식). 읽을 수 없으면 그대로 돌려준다. */
export function kstShortTime(value: string): string {
  const date = parseServerTime(value);
  if (!date) return value;
  const p = Object.fromEntries(KST_PARTS.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Instant → 그 시각이 속한 회계 기간 (한국 시간 기준 "2026-11") */
export function kstMonth(value: string): string | null {
  const date = parseServerTime(value);
  if (!date) return null;
  const p = Object.fromEntries(KST_PARTS.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}`;
}


/** "2026-11" 부터 "2027-01" 까지의 달 (오래된 것부터). 형식이 틀리면 빈 배열 */
export function monthsBetween(from: string, to: string): string[] {
  const parse = (v: string) => {
    const m = /^(\d{4})-(\d{2})$/.exec(v);
    return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
  };
  const a = parse(from);
  const b = parse(to);
  if (a === null || b === null) return [];
  const months: string[] = [];
  for (let i = a; i <= b; i++) months.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  return months;
}

/** "2026-11" 의 다음 달 */
export function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
