// 손글씨 카드(ui-redesign-plan.md §3.3): 흰 종이를 살짝 기울이고 옅은 그림자를 준다. 그림자는 이 카드와 떠 있는 것에만 쓴다.
// 판매자가 적은 "이번 회차 한마디"를 그대로 보이며, 한마디가 없으면 부르는 쪽에서 카드를 그리지 않는다.
export default function HandwrittenNote({
  note,
  source,
  className,
}: {
  note: string;
  /** 누가 무엇을 두고 한 말인지. 예: "디어 오키드 · K9 한마디" */
  source: string;
  className?: string;
}) {
  return (
    <figure
      className={`m-0 rotate-[-1.4deg] px-5 pt-[18px] pb-3.5 ${className ?? ''}`}
      style={{
        background: 'var(--color-surface)',
        boxShadow: '0 10px 26px rgba(90, 50, 30, 0.14)',
      }}
    >
      <blockquote
        className="m-0 text-[27px] leading-[1.16]"
        style={{ color: 'var(--color-handwriting)', fontFamily: 'var(--font-hand)' }}
      >
        {note}
      </blockquote>
      <figcaption
        className="mt-1.5 text-[13px] leading-[1.5]"
        style={{ color: 'var(--color-text-secondary)' }}
      >
        {source}
      </figcaption>
    </figure>
  );
}
