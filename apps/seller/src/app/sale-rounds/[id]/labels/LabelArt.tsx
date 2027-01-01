import type { LabelLayout, LabelSize } from '@/lib/label-layout';

// 라벨 한 장의 그림. 미리보기와 종이가 같은 그림을 쓴다.
// 좌표를 0.1mm 단위로 그려, 브라우저의 "가장 작은 글자" 설정이 작은 글자를 키우지 못하게 한다.
const UNITS_PER_MM = 10;

export function LabelArt({ layout, size }: { layout: LabelLayout; size: LabelSize }) {
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${size.width * UNITS_PER_MM} ${size.height * UNITS_PER_MM}`}
      // 어두운 화면에서도 종이처럼 흰 바탕에 검은 글자다. 라벨 프린터는 회색을 점으로 찍으므로 쓰지 않는다.
      style={{ display: 'block', width: '100%', height: '100%', background: '#fff' }}
      fill="#000"
      fontFamily="var(--font-family)"
      fontWeight={700}
    >
      {layout.texts.map((text) => (
        <text
          key={`${text.x}:${text.y}`}
          x={text.x * UNITS_PER_MM}
          y={text.y * UNITS_PER_MM}
          fontSize={text.size * UNITS_PER_MM}
          textAnchor={text.anchor}
        >
          {text.text}
        </text>
      ))}
    </svg>
  );
}
