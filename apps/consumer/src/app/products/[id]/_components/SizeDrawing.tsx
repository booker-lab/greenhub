import { DRAWING, sizeDrawing, type SizeDrawingInput } from '../_lib/size-drawing';

const LINE = 'var(--color-orchid-line)';
const RULER = 'var(--color-text-disabled)';
// 꽃 가운데의 진한 분홍. 이 그림에만 쓴다.
const FLOWER_HEART = '#c0307e';
// 그림은 칸 폭에 맞춰 커진다. 화면에서 휴대폰·PC 모두 14~16px로 읽히게 그림 안 크기를 나눈다.
const TEXT = 'text-[16px] pc:text-[10px]';

/** 화분을 500ml 물병 옆에 실제 비율로 놓은 선 그림. */
export default function SizeDrawing(input: SizeDrawingInput) {
  const { heightCm, potDiameterCm } = input;
  const { plantTop, pot, leaf, stems, flowers, bottle, rulerTextUpright } = sizeDrawing(input);
  const { width, height, ground, rulerX } = DRAWING;
  const heightText = `키 약 ${heightCm}cm`;
  const potText = potDiameterCm ? `화분 지름 약 ${potDiameterCm}cm` : null;
  const middle = (plantTop + ground) / 2;
  const { half, rise } = leaf;
  // 물병: 몸통 → 어깨 → 목. 너비와 높이에 대한 비율로 그린다.
  const w = bottle.width / 2;
  const shoulder = bottle.top + bottle.height * 0.36;
  const neck = bottle.top + bottle.height * 0.16;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${heightText}${potText ? `, ${potText}` : ''}인 화분을 높이 약 21cm인 500ml 물병 옆에 같은 비율로 놓은 그림`}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="block h-auto w-full"
    >
      <path d={`M14 ${ground}H326`} stroke="var(--color-border)" strokeWidth="2" />
      <path
        d={`M${rulerX} ${plantTop}V${ground}M${rulerX - 6} ${plantTop}h12M${rulerX - 6} ${ground}h12`}
        stroke={RULER}
        strokeWidth="1.5"
      />
      <text
        className={TEXT}
        fill="var(--color-text)"
        fontWeight="700"
        {...(rulerTextUpright
          ? {
              x: rulerX - 11,
              y: middle,
              textAnchor: 'middle',
              transform: `rotate(-90 ${rulerX - 11} ${middle})`,
            }
          : { x: 8, y: plantTop - 9 })}
      >
        {heightText}
      </text>

      <g stroke={LINE} strokeWidth="2.2">
        <path
          d={`M${pot.x - pot.width / 2} ${pot.top}h${pot.width}L${pot.x + pot.bottomWidth / 2} ${ground}h${-pot.bottomWidth}z`}
          fill="var(--color-apricot)"
        />
        {stems.map((d) => (
          <path key={d} d={d} />
        ))}
        {[-1, 1].map((side) => (
          <path
            key={side}
            d={`M${pot.x} ${pot.top}c${side * half * 0.3} ${-rise * 1.2} ${side * half * 0.75} ${-rise * 1.2} ${side * half} ${-rise * 0.5}c${-side * half * 0.25} ${rise * 0.8} ${-side * half * 0.7} ${rise} ${-side * half} ${rise * 0.5}z`}
            fill="var(--color-orchid-leaf)"
          />
        ))}
      </g>
      {flowers.map(({ x, y, r }) => (
        <g key={`${x}-${y}`}>
          <circle
            cx={x}
            cy={y}
            r={r}
            fill="var(--color-surface)"
            stroke={LINE}
            strokeWidth={Math.min(2.2, r * 0.3)}
          />
          <circle cx={x} cy={y} r={r * 0.28} fill={FLOWER_HEART} />
        </g>
      ))}

      <g stroke={RULER} strokeWidth="2" fill="var(--color-bg)">
        <path
          d={`M${bottle.x - w} ${ground}V${shoulder}Q${bottle.x - w * 0.5} ${neck + (shoulder - neck) * 0.3} ${bottle.x - w * 0.5} ${neck}V${bottle.top}H${bottle.x + w * 0.5}V${neck}Q${bottle.x + w * 0.5} ${neck + (shoulder - neck) * 0.3} ${bottle.x + w} ${shoulder}V${ground}z`}
        />
        <path
          d={`M${bottle.x - w} ${bottle.top + bottle.height * 0.52}h${bottle.width}M${bottle.x - w} ${bottle.top + bottle.height * 0.78}h${bottle.width}`}
        />
      </g>

      <g className={TEXT} fill="var(--color-text-secondary)" textAnchor="middle">
        {potText && (
          <text x={pot.x} y={ground + 21}>
            {potText}
          </text>
        )}
        <text x={bottle.x} y={ground + 21}>
          500ml 물병
        </text>
      </g>
    </svg>
  );
}
