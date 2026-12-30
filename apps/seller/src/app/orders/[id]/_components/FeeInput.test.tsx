import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FeeInput } from './FeeInput';

type Props = {
  children?: ReactNode;
  id?: string;
  value?: string;
  onClick?: () => void;
  onChange?: (event: { currentTarget: { value: string } }) => void;
};

function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.children)];
}

/** 손으로 고친 입력칸 글자(typed)를 넣고, 부모가 받은 값을 다시 그렸을 때 보이는 글자를 돌려준다. */
function edit(value: string | number, typed: string) {
  const draw = (current: string | number, onChange: (next: string | number) => void) =>
    collect(FeeInput({ id: 'fee', value: current, disabled: false, onChange }));
  let next = value;
  const input = draw(value, (changed) => {
    next = changed;
  }).find((el) => el.props.id === 'fee');
  input?.props.onChange?.({ currentTarget: { value: typed } });
  return draw(next, vi.fn()).find((el) => el.props.id === 'fee')?.props.value;
}

describe('재배송비 칸', () => {
  it('입력칸에는 숫자만 두고 단위는 옆에 보인다', () => {
    const html = renderToStaticMarkup(
      <FeeInput id="fee" value={10_000} disabled={false} onChange={() => {}} />,
    );
    expect(html).toMatch(/<input[^>]*value="10000"/);
    expect(html).toContain('>원</span>');
  });

  it('끝에서 한 글자씩 지우고, 가운데를 고치고, 비운 뒤 다시 쓴 글자가 그대로 남는다', () => {
    expect(edit(10_000, '1000')).toBe('1000');
    expect(edit('1000', '100')).toBe('100');
    expect(edit(10_000, '0000')).toBe('0000');
    expect(edit('0000', '50000')).toBe('50000');
    expect(edit(10_000, '')).toBe('');
    expect(edit('', '7')).toBe('7');
  });

  it('숫자가 아닌 글자는 받지 않는다', () => {
    expect(edit('', '5,000원')).toBe('5000');
  });

  it('위·아래 버튼은 1,000원씩 바꾸고 0원 아래로 내려가지 않는다', () => {
    const onChange = vi.fn();
    const [up, down] = collect(
      FeeInput({ id: 'fee', value: '0500', disabled: false, onChange }),
    ).filter((el) => el.type === 'button');
    up.props.onClick?.();
    down.props.onClick?.();
    expect(onChange.mock.calls).toEqual([[1500], [0]]);
  });
});
