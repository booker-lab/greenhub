import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VarietyPackageNotice } from './VarietyPackageNotice';

const done = { title: '리사(1월 11일 15:20에 만든 파일)', filled: ['품종 소개'], note: null };
const draw = (props: Partial<Parameters<typeof VarietyPackageNotice>[0]>) =>
  renderToStaticMarkup(
    <VarietyPackageNotice done={null} undone={false} disabled={false} onUndo={() => {}} {...props} />,
  );

describe('도감 파일 불러오기 결과', () => {
  it('불러오기 전에는 보이지 않는다', () => {
    expect(draw({})).toBe('<div class="sr-only"><div role="status"></div></div>');
  });

  it('채운 칸과 되돌리기를 보이고, 저장하는 동안에는 되돌리기를 막는다', () => {
    const html = draw({ done });
    expect(html).toContain('리사(1월 11일 15:20에 만든 파일)을 불러왔어요.');
    expect(html).toContain('채운 칸: 품종 소개');
    expect(html).toContain('불러오기 전으로 되돌리기');
    expect(html).not.toContain('disabled=""');
    expect(draw({ done, disabled: true })).toContain('disabled=""');
  });

  it('되돌린 뒤에는 되돌렸다고만 알린다', () => {
    const html = draw({ undone: true });
    expect(html).toContain('불러오기 전으로 되돌렸어요.');
    expect(html).not.toContain('<button');
  });
});
