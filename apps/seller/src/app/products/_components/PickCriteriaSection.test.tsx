import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// PickCriteriaSection의 로컬 useState/useId/useEffect를 테스트에서 직접 다루기 위해 최소 대체한다.
// DOM 없이 컴포넌트가 돌려준 요소 트리를 훑어 버튼·입력 핸들러를 호출한다(ProductExtrasSection 테스트와 같은 방식).
const hookState = vi.hoisted(() => ({
  input: '',
  setInput: vi.fn(),
  effects: [] as Array<{ effect: () => void; deps?: unknown[] }>,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useId: () => 'pick-criteria-input',
    useState: () => [hookState.input, hookState.setInput],
    useEffect: (effect: () => void, deps?: unknown[]) => {
      hookState.effects.push({ effect, deps });
    },
  };
});

type Props = {
  children?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  'aria-pressed'?: boolean;
  value?: string;
  placeholder?: string;
  onChange?: (event: { currentTarget: { value: string } }) => void;
};

const { PickCriteriaSection } = await import('./PickCriteriaSection');
const { FREQUENT_PICK_CRITERIA } = await import('./pickCriteria');

function collect(node: ReactNode): ReactElement<Props>[] {
  const found: ReactElement<Props>[] = [];
  const visit = (current: ReactNode): void => {
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    if (typeof current !== 'object' || current === null || !('props' in current)) return;
    const element = current as ReactElement<Props>;
    found.push(element);
    visit(element.props.children);
  };
  visit(node);
  return found;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object' && node !== null && 'props' in node) {
    return textOf((node as ReactElement<Props>).props.children);
  }
  return '';
}

function buttonByText(tree: ReactNode, label: string): ReactElement<Props> {
  const found = collect(tree).find(
    (element) => typeof element.props.onClick === 'function' && textOf(element.props.children) === label,
  );
  if (!found) throw new Error(`버튼을 찾지 못했습니다: ${label}`);
  return found;
}

function input(tree: ReactNode): ReactElement<Props> {
  const found = collect(tree).find((element) => element.props.placeholder?.startsWith('예:'));
  if (!found) throw new Error('직접 쓰기 입력칸을 찾지 못했습니다.');
  return found;
}

function pick(resetToken = 0, value: string[] = []) {
  return PickCriteriaSection({ value, onChange: () => {}, resetToken });
}

describe('PickCriteriaSection', () => {
  beforeEach(() => {
    hookState.input = '';
    hookState.setInput.mockReset();
    hookState.effects = [];
  });

  it('자주 쓰는 기준 칩을 누르면 넣고, 이미 넣은 칩은 다시 눌러 뺀다', () => {
    const onChange = vi.fn();
    const first = FREQUENT_PICK_CRITERIA[0];
    const addTree = PickCriteriaSection({ value: [], onChange, resetToken: 0 });
    const addChip = buttonByText(addTree, first);
    expect(addChip.props['aria-pressed']).toBe(false);
    addChip.props.onClick?.();
    expect(onChange).toHaveBeenCalledWith([first]);

    const removeTree = PickCriteriaSection({ value: [first], onChange, resetToken: 0 });
    const removeChip = buttonByText(removeTree, first);
    expect(removeChip.props['aria-pressed']).toBe(true);
    onChange.mockReset();
    removeChip.props.onClick?.();
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('직접 쓴 기준을 넣으면 앞뒤 공백을 걷어 전달하고 입력칸을 비운다', () => {
    const onChange = vi.fn();
    hookState.input = '  직접 쓴 기준  ';
    const tree = PickCriteriaSection({ value: [], onChange, resetToken: 0 });
    expect(input(tree).props.value).toBe('  직접 쓴 기준  ');
    input(tree).props.onChange?.({ currentTarget: { value: ' 바꾼 값 ' } });
    expect(hookState.setInput).toHaveBeenCalledWith(' 바꾼 값 ');

    const addButton = buttonByText(tree, '넣기');
    expect(addButton.props.disabled).toBe(false);
    addButton.props.onClick?.();
    expect(onChange).toHaveBeenCalledWith(['직접 쓴 기준']);
    expect(hookState.setInput).toHaveBeenCalledWith('');
  });

  it('빈칸·중복·API 기준 40자 초과는 넣지 못하게 막는다', () => {
    hookState.input = '   ';
    expect(buttonByText(pick(), '넣기').props.disabled).toBe(true);

    hookState.input = ' 봉오리가 단단한 것 ';
    const duplicateTree = PickCriteriaSection({
      value: ['봉오리가 단단한 것'],
      onChange: () => {},
      resetToken: 0,
    });
    expect(buttonByText(duplicateTree, '넣기').props.disabled).toBe(true);
    expect(collect(duplicateTree).some((el) => textOf(el.props.children) === '이미 넣은 기준이에요.')).toBe(
      true,
    );

    hookState.input = `${'가'.repeat(40)}🌹`;
    const tooLongTree = pick();
    expect(buttonByText(tooLongTree, '넣기').props.disabled).toBe(true);
    expect(
      collect(tooLongTree).some(
        (element) => textOf(element.props.children) === '기준은 하나에 40자까지 쓸 수 있어요.',
      ),
    ).toBe(true);

    hookState.input = `${'가'.repeat(39)}🌹`;
    expect(buttonByText(pick(), '넣기').props.disabled).toBe(false);
  });

  it('기준이 최대 개수면 칩·입력칸·넣기 버튼을 막는다', () => {
    const full = Array.from({ length: 8 }, (_, index) => `직접 기준 ${index + 1}`);
    const tree = PickCriteriaSection({ value: full, onChange: () => {}, resetToken: 0 });
    const chips = collect(tree).filter((element) => element.props['aria-pressed'] !== undefined);
    expect(chips).toHaveLength(FREQUENT_PICK_CRITERIA.length);
    for (const chip of chips) expect(chip.props.disabled).toBe(true);
    expect(input(tree).props.disabled).toBe(true);
    expect(buttonByText(tree, '넣기').props.disabled).toBe(true);
  });

  it('초기화 신호가 바뀌면 직접 쓰기 칸을 비운다', () => {
    pick(0);
    expect(hookState.effects).toHaveLength(1);
    expect(hookState.effects[0].deps).toEqual([0]);
    hookState.effects[0].effect();
    expect(hookState.setInput).toHaveBeenCalledWith('');

    hookState.setInput.mockReset();
    hookState.input = '';
    const nextTree = pick(1);
    expect(input(nextTree).props.value).toBe('');

    hookState.setInput.mockReset();
    hookState.input = '남아 있던 글자';
    pick(2);
    const effect = hookState.effects[hookState.effects.length - 1];
    expect(effect.deps).toEqual([2]);
    effect.effect();
    expect(hookState.setInput).toHaveBeenCalledWith('');
  });
});
