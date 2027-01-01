import { createPortal } from 'react-dom';
import type { LabelLayout, LabelSize } from '@/lib/label-layout';
import { LabelArt } from './LabelArt';

/**
 * 종이에만 나오는 라벨 묶음. 화면에서는 숨기고, 인쇄할 때는 앱의 나머지(머리·하단 탭·알림)를 모두 숨긴다.
 * body 바로 아래에 두어야 다른 요소를 통째로 숨길 수 있고 빈 쪽이 생기지 않는다.
 */
function printCss({ width, height }: LabelSize): string {
  return `
@page { size: ${width}mm ${height}mm; margin: 0; }
@media screen { [data-label-sheet] { display: none; } }
@media print {
  :root { color-scheme: light !important; }
  html, body {
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #fff !important;
  }
  body > *:not([data-label-sheet]) { display: none !important; }
  [data-label-sheet] > div {
    width: ${width}mm;
    height: ${height}mm;
    overflow: hidden;
    break-inside: avoid;
    break-after: page;
  }
  [data-label-sheet] > div:last-child { break-after: auto; }
}`;
}

export function LabelPrintSheet({
  labels,
  size,
}: {
  labels: ReadonlyArray<{ key: string; layout: LabelLayout }>;
  size: LabelSize;
}) {
  return createPortal(
    <div data-label-sheet="">
      <style>{printCss(size)}</style>
      {labels.map(({ key, layout }) => (
        <div key={key}>
          <LabelArt layout={layout} size={size} />
        </div>
      ))}
    </div>,
    document.body,
  );
}
