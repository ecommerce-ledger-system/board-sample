// How to 모달 본문: 보드 사용법. 데이터를 부르지 않는 정적 설명이다.
// 원장 분개는 lib/local/engine.ts(= backend LedgerEventType), 상태 전이는 lib/order-rules.ts 와 맞춰 둔다.

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="border-b-[3px] border-nb-ink pb-1 font-display text-lg">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <span className="border-2 border-nb-ink bg-nb-bg px-1 font-mono text-xs font-bold whitespace-nowrap">
      {children}
    </span>
  );
}

const STEPS: { title: string; body: React.ReactNode }[] = [
  {
    title: "빠르게 시작하려면: 데모 데이터",
    body: (
      <>
        처음 열면 지난 6주 동안의 회원·충전·주문과 그에 따른 원장 기록(정산
        입금, 지난달 결산 정리 분개 포함)이 채워져 있어요. <Key>데모 데이터</Key>
        버튼의 전체 초기화로 비우고 다시 만들 수 있어요(데이터가 없을 때만
        만들어져요). 아래 순서는 직접 넣어 볼 때예요.
      </>
    ),
  },
  {
    title: "회원 2명 가입",
    body: (
      <>
        <Key>member</Key> 칸 이름 옆 <Key>+</Key> 로 구매자와 판매자를
        가입시켜요. 가입하면 회원 예치금 계정도 함께 생겨요.
      </>
    ),
  },
  {
    title: "구매자 예치금 충전 (선택)",
    body: (
      <>
        구매자 카드를 눌러 회원 상세에서 금액을 넣고 충전해요. 예치금으로
        결제하지 않을 거면 건너뛰어도 돼요.
      </>
    ),
  },
  {
    title: "주문 추가",
    body: (
      <>
        <Key>orders</Key> 의 <Key>+</Key> 로 구매자·판매자·결제수단을 고르고
        예치금 사용액과 결제 금액을 넣어요. 수수료(10%)와 판매자 정산금이 미리
        보여요. 예치금이 잔액보다 많으면 주문이 만들어지지 않아요.
      </>
    ),
  },
  {
    title: "주문 상태 바꾸기",
    body: (
      <>
        주문 카드를 누르거나 <Key>order_histories</Key> 의 <Key>+</Key> 로
        상태를 바꿔요. 바꿀 때마다 이력이 한 줄 쌓여요. 고를 수 있는 다음 상태만
        보이고, 누가 바꾸는지(구매자/판매자)는 자동으로 정해져요.
      </>
    ),
  },
  {
    title: "원장 확인",
    body: (
      <>
        <Key>ledger_transactions</Key> · <Key>ledger_entries</Key> 칸에 분개가
        자동으로 쌓여요. 거래·분개·계정을 누르면 상세와 계정별 원장이 보여요.
      </>
    ),
  },
  {
    title: "PG 정산 입금",
    body: (
      <>
        카드·계좌이체·휴대폰 결제는 결제완료 때 미수금으로 잡히고, 바로 이어서
        PG 가 수수료(카드 2.2%, 계좌이체 1.0%, 휴대폰 3.5%)를 떼고 입금해
        미수금이 지워져요. 따로 기록할 필요가 없어요. 카드·휴대폰 결제를 결제
        후 취소하면 PG 가 입금액과 수수료를 돌려받아요(정산 회수).
      </>
    ),
  },
];

const FLOW: { label: string; by: string }[] = [
  { label: "주문생성 → 결제완료", by: "구매자" },
  { label: "결제완료 → 상품준비", by: "판매자" },
  { label: "상품준비 → 배송중", by: "판매자" },
  { label: "배송중 → 배송완료", by: "판매자" },
  { label: "배송완료 → 구매확정", by: "구매자" },
];

const POSTINGS: { when: string; debit: string; credit: string }[] = [
  { when: "예치금 충전", debit: "보통예금", credit: "회원 예치금" },
  {
    when: "주문 생성 (예치금 사용 시)",
    debit: "회원 예치금",
    credit: "예치금 결제 예약금",
  },
  {
    when: "결제완료 (결제수단)",
    debit: "카드 매출채권 · 계좌이체 미수금 · 휴대폰 결제 미수금",
    credit: "주문결제보관금",
  },
  {
    when: "결제완료 (예치금)",
    debit: "예치금 결제 예약금",
    credit: "주문결제보관금",
  },
  {
    when: "결제 전 취소 (예치금 사용 시)",
    debit: "예치금 결제 예약금",
    credit: "회원 예치금 (예약 해제)",
  },
  {
    when: "결제 후 취소",
    debit: "주문결제보관금",
    credit: "결제수단 채권 (계좌이체는 회원 예치금으로 환불) · 회원 예치금",
  },
  {
    when: "결제 후 취소 · PG 정산 회수 (카드·휴대폰)",
    debit: "결제수단 채권",
    credit: "보통예금 (실입금액) · 지급수수료 (PG 수수료)",
  },
  {
    when: "구매확정",
    debit: "주문결제보관금",
    credit: "판매자 회원 예치금 (정산금) · 판매수수료 수익",
  },
  {
    when: "PG 정산 입금 (결제완료 직후)",
    debit: "보통예금 (실입금액) · 지급수수료 (PG 수수료)",
    credit: "카드 매출채권 · 계좌이체 미수금 · 휴대폰 결제 미수금",
  },
  {
    when: "역분개",
    debit: "원 거래의 대변 계정",
    credit: "원 거래의 차변 계정 (같은 금액)",
  },
  {
    when: "기간 마감",
    debit: "수익 계정 (잔액을 0 으로)",
    credit: "비용 계정 (잔액을 0 으로) · 이익잉여금 (당기순이익)",
  },
];

const CLOSING: { label: string; color: string; body: string }[] = [
  {
    label: "시산표 · 마감 (수정 전 시산표)",
    color: "bg-nb-orange",
    body: "결산할 달을 골라 기간 시산표의 수정 전 열을 봐요. 정리·마감 분개를 뺀 그 달 말 잔액이고, 차변과 대변이 같으면 균형이에요.",
  },
  {
    label: "결산 정리 분개",
    color: "bg-nb-yellow",
    body: "결산할 달과 미수수익·미지급비용·선급비용·선수수익·대손충당금 중 종류, 금액을 골라 기록해요. 지난 달은 그 달 말일 23:59:59(한국 시간)로 들어가요. 미수수익·미지급비용은 다음 달 1일 자동 역분개가 기본으로 켜져요.",
  },
  {
    label: "시산표 · 마감 (수정 후 시산표)",
    color: "bg-nb-orange",
    body: "같은 달의 수정 후 열에서 정리 분개까지 반영한 잔액을 봐요. 정리 분개로 바뀐 계정에 표시가 붙어요.",
  },
  {
    label: "재무제표",
    color: "bg-nb-violet",
    body: "달을 골라 그 달 손익계산서와 그 달 말 재무상태표를 만들어요.",
  },
  {
    label: "시산표 · 마감 (기간 마감)",
    color: "bg-nb-orange",
    body: "다시 시산표 · 마감을 열어 마지막으로 마감해요. 손익을 이익잉여금으로 넘기는 마감 분개가 기록되고, 그 달로는 더 기록할 수 없어요. 가장 최근에 마감한 달은 마감 취소할 수 있어요.",
  },
];

export function HowTo() {
  return (
    <div className="flex flex-col gap-6 text-sm">
      <p className="font-semibold">
        회원이 예치금을 충전하고 주문하면, 주문 상태가 바뀔 때마다 원장이
        복식부기 원장에 분개를 남겨요. 이 보드는 그 흐름을 칸으로 보여줘요.
      </p>

      <Section title="1. 따라 해 보기">
        <ol className="flex flex-col gap-2">
          {STEPS.map((s, i) => (
            <li
              key={s.title}
              className="flex gap-3 border-[3px] border-nb-ink bg-nb-paper p-3"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center border-2 border-nb-ink bg-nb-yellow font-mono font-bold">
                {i + 1}
              </span>
              <div>
                <p className="font-bold">{s.title}</p>
                <p className="mt-0.5 leading-relaxed">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="2. 주문 상태 흐름">
        <ul className="flex flex-wrap gap-2">
          {FLOW.map((f) => (
            <li
              key={f.label}
              className="border-2 border-nb-ink bg-nb-bg px-2 py-1 font-semibold"
            >
              {f.label} <span className="text-xs text-nb-ink/60">· {f.by}</span>
            </li>
          ))}
        </ul>
        <p className="leading-relaxed text-nb-ink/80">
          구매자는 주문생성·결제완료·상품준비 상태에서 취소할 수 있고, 배송완료
          뒤에는 반품요청(구매자) → 반품완료(판매자)로 갈 수 있어요.
        </p>
      </Section>

      <Section title="3. 원장에 기록되는 때">
        <div className="overflow-x-auto">
          <table className="w-full border-[3px] border-nb-ink [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-2">
            <thead className="bg-nb-bg text-left">
              <tr className="border-b-[3px] border-nb-ink">
                <th scope="col">언제</th>
                <th scope="col">차변</th>
                <th scope="col">대변</th>
              </tr>
            </thead>
            <tbody>
              {POSTINGS.map((p) => (
                <tr key={p.when} className="border-b-2 border-nb-ink align-top">
                  <th
                    scope="row"
                    className="text-left font-bold whitespace-nowrap"
                  >
                    {p.when}
                  </th>
                  <td>{p.debit}</td>
                  <td>{p.credit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="leading-relaxed text-nb-ink/80">
          상품준비·배송중·배송완료와 반품은 원장에 기록하지 않아요. 원장이
          실패하면(예: 예치금 부족) 주문 변경도 함께 취소돼요.
        </p>
      </Section>

      <Section title="4. 결산하기 (시산표 · 마감은 처음과 마지막에 두 번 열어요)">
        <ol className="flex flex-col gap-2">
          {CLOSING.map((c) => (
            <li key={c.label} className="flex items-start gap-3">
              <span
                className={`shrink-0 border-2 border-nb-ink px-2 py-0.5 font-bold whitespace-nowrap ${c.color}`}
              >
                {c.label}
              </span>
              <span className="pt-0.5 leading-relaxed">{c.body}</span>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="5. 알아 둘 것">
        <ul className="flex list-disc flex-col gap-1 pl-5 leading-relaxed">
          <li>
            원장 기록은 지우거나 고칠 수 없어요. 충전·정리 분개를 잘못
            넣었으면 거래 상세나 목록에서 역분개하세요. 한 거래는 한 번만
            역분개돼요. 주문 거래(정산 입금 포함)와 마감 분개는 역분개할 수 없어요.
          </li>
          <li>같은 충전·정리 분개 요청이 두 번 가도 한 번만 기록돼요.</li>
          <li>
            회계 기간은 한국 시간 기준 한 달이에요. 끝난 달만, 오래된 달부터
            차례로 마감할 수 있어요. 마감한 달로는 원장 기록도, 그 기록을 부르는
            주문 변경도 거절돼요(409).
          </li>
          <li>
            각 칸은 최근 100건까지 보여줘요(칸 머리에 표시/전체). 주문 상세의
            분개는 그 주문으로 따로 불러오지만, 변경 이력은 불러온 범위 안에서만
            보여요. 시각은 모두 한국 시간(KST)이에요.
          </li>
          <li>
            데이터는 서버 없이 이 브라우저에만 저장돼요. <Key>데모 데이터</Key>
            버튼에서 전체 초기화한 뒤 다시 만들면 처음 상태로 돌아가요.
          </li>
        </ul>
      </Section>
    </div>
  );
}
