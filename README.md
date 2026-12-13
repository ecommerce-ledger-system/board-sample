# board-sample

[board](https://github.com/ecommerce-ledger-system/board) 를 서버 없이 브라우저에서만 돌아가게 만든 데모입니다. 회원 가입, 예치금 충전, 주문과 상태 변경, 복식부기 원장, 시산표·결산 정리 분개·재무제표까지 board 와 똑같이 써 볼 수 있습니다. Vercel 에 정적 페이지로 올려 홍보용으로 씁니다.

```bash
npm install
npm run dev     # http://localhost:3001
npm run build   # 정적 페이지로 빌드 (/ 는 prerender)
```

## board 와 다른 점

| | board | board-sample |
|---|---|---|
| 데이터 | backend(api.ledger.com) + H2 DB | 방문자 브라우저의 `localStorage` (방문자마다 따로) |
| 호출 | Server Action → `lib/backend.ts` → HTTP | 클라이언트 함수 → `lib/api.ts` → `lib/local/engine.ts` |
| 규칙 | backend 가 판단 | 엔진이 backend 규칙을 그대로 옮겨 판단 (오류 메시지·상태 코드도 같음) |
| 처음 데이터 | DB 에 있는 것 | 지난 6주 데모 데이터를 만들어 채움 |
| 배포 | Docker / `next start` | Vercel (서버 코드 없음) |

화면(`components/`)은 board 와 같습니다. 제목 아래에 데모 안내와 `데모 데이터 다시 채우기`·`빈 보드로 시작` 버튼만 더했습니다.

## 구조

| 경로 | 내용 |
|---|---|
| `lib/local/engine.ts` | backend 규칙: 시스템 계정 16개, 이벤트 13종 분개 규칙, 전기(회원 예치금 음수 금지), 같은 이벤트 한 번만 기록, 주문 생성·상태 전이·수수료, 주문 → 원장 기록, 시산표(수정 전/후), 계정별 원장 |
| `lib/local/store.ts` | `localStorage` 저장소. 쓰기는 복사본에 적용하고 성공할 때만 바꿔 끼운다 (예치금 부족이면 주문·이력·원장이 함께 취소된다) |
| `lib/local/seed.ts` | 데모 데이터: 고정 시드로 지난 6주 사건(가입 → 충전 → 주문 → 상태 변경 → 결산 정리 분개)을 시간 순으로 엔진에 실행 |
| `lib/api.ts` | board `lib/backend.ts` 와 같은 함수 이름·응답 모양 |
| `app/actions.ts` | board 의 Server Action 을 클라이언트 함수로 (`"use server"`·`refresh()` 제거) |
| `components/LocalBoard.tsx` | 저장소를 구독해서 보드를 다시 그린다. 서버 렌더링 때는 뼈대만 |

## 데모 데이터

처음 열 때 한 번 만들고(약 15ms) 저장합니다. 시각은 "지금"을 기준으로 당겨집니다.

- 회원 30명: 판매자 10명(공방·로스터리 등), 구매자 20명. 이메일은 모두 `@example.com`
- 주문 130건, 주문 이력 약 650건: 구매확정이 가장 많고, 주문생성·결제완료·상품준비·배송중·배송완료·취소(결제 전/후)·반품요청·반품완료가 모두 있음
- 결제수단은 카드·계좌이체·휴대폰, 약 30% 는 예치금을 일부 또는 전부 사용
- 원장 거래 약 300건, 분개 약 680줄. 예치금 충전 32건, 결산 정리 분개 3건(미지급비용·선급비용·대손충당금)
- 모든 거래는 차변 = 대변, 수정 전·후 시산표 모두 균형, 회원 예치금은 음수 없음

## Vercel 배포

1. Vercel 에서 이 저장소를 Import 합니다. Framework 는 Next.js 로 자동 인식되고, 환경 변수는 필요 없습니다.
2. Build Command `next build`, Output 은 기본값 그대로 둡니다.

데이터는 방문자 브라우저에만 저장되므로 서버 비용·개인정보 저장이 없습니다. 방문자가 바꾼 내용은 다른 사람에게 보이지 않습니다.
