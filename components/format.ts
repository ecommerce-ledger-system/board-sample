/** "2026-12-11T00:44:14.123456" (LocalDateTime) → "12-11 00:44". 시간대 변환을 하지 않아 서버·클라이언트 결과가 같다. */
export function shortTime(value: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  return m ? `${m[1]}-${m[2]} ${m[3]}:${m[4]}` : value;
}

export function won(n: number): string {
  return `${n.toLocaleString("ko-KR")}원`;
}
