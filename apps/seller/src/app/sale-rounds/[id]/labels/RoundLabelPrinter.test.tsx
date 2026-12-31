import type { RoundPackingRow } from '@greenhub/shared';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../../testing/hook-harness';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown> }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('react-dom', async (original) => ({
  ...(await original<typeof import('react-dom')>()),
  flushSync: (run: () => void) => run(),
}));
vi.mock('../../../../components/Button', () => ({ Button: () => null }));
vi.mock('../../../../components/Field', () => ({ Field: () => null, FieldLabel: () => null }));
vi.mock('../../../../components/SegmentedTabs', () => ({ SegmentedTabs: () => null }));
vi.mock('../../../../components/StateViews', () => ({ EmptyState: () => null }));

const { RoundLabelPrinter } = await import('./RoundLabelPrinter');
const { LabelPrintSheet } = await import('./LabelPrintSheet');
const { LABEL_SETTINGS_STORAGE_KEY } = await import('../../../../lib/round-labels');

type Props = Record<string, unknown> & { children?: ReactNode };
type Element = ReactElement<Props>;
function findAll(node: ReactNode, match: (element: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [...(match(element) ? [element] : []), ...findAll(element.props.children, match)];
}
function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  if (!node || typeof node !== 'object' || !('props' in node)) return '';
  return text((node as Element).props.children);
}

const row = (orderId: string, over: Partial<RoundPackingRow> = {}): RoundPackingRow => ({
  orderId,
  orderNumber: null,
  status: 'PREPARING',
  cancelling: false,
  createdAt: null,
  buyerName: '이준호',
  recipientName: null,
  addressLabel: '101동 1203호',
  packageLabel: null,
  requestNote: null,
  items: [{ roundItemId: null, productId: null, productName: '만천홍', quantity: 2, options: [] }],
  ...over,
});
let rows = [row('a'), row('b', { packageLabel: '축하해요' })];

const draw = () => harness.render(() => RoundLabelPrinter({ rows }) as ReactNode);
const button = (label: string) =>
  findAll(draw(), (element) => 'onClick' in element.props && text(element) === label)[0];
const press = (label: string) => (button(label).props.onClick as () => void)();
/** 지금 종이에 나올 라벨. */
const sheet = () => {
  const [found] = findAll(draw(), (element) => element.type === LabelPrintSheet);
  return (found.props.labels as { key: string }[]).map(({ key }) => key);
};
const card = (key: string) => findAll(draw(), (element) => element.key === key)[0].props.children;
const check = (key: string, checked: boolean) =>
  ((card(key) as Element).props.onCheckedChange as (checked: boolean) => void)(checked);

const saved = new Map<string, string>();
const listeners = new Map<string, () => void>();
const print = vi.fn();
let printed: string[] = [];

beforeEach(() => {
  harness.reset();
  saved.clear();
  listeners.clear();
  printed = [];
  rows = [row('a'), row('b', { packageLabel: '축하해요' })];
  print.mockReset().mockImplementation(() => {
    printed = sheet();
  });
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    print,
  });
  vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } });
  draw();
});
afterEach(() => vi.unstubAllGlobals());

const ALL = ['receiver:a:1', 'receiver:a:2', 'receiver:b:1', 'receiver:b:2'];

describe('라벨 고르고 인쇄하기', () => {
  it('처음에는 모두 골라져 있고 단추에 장수를 쓴다', async () => {
    press('라벨 4장 인쇄');
    await vi.waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(printed).toEqual(ALL);
  });

  it('모두 뺀 뒤 한 장만 골라 다시 인쇄한다', async () => {
    press('모두 빼기');
    expect(button('라벨 0장 인쇄').props.disabled).toBe(true);
    check('receiver:b:1', true);
    press('라벨 1장 인쇄');
    await vi.waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(printed).toEqual(['receiver:b:1']);
  });

  it('시험 인쇄는 고른 것 가운데 첫 장만 보내고, 끝나면 고른 라벨로 돌아온다', async () => {
    check('receiver:a:1', false);
    press('첫 장만 시험 인쇄');
    await vi.waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(printed).toEqual(['receiver:a:2']);
    listeners.get('afterprint')?.();
    expect(sheet()).toEqual(ALL.slice(1));
  });

  it('다시 읽어 취소된 주문이 빠지면 종이에서도 빠진다', () => {
    rows = [row('a', { cancelling: true }), rows[1]];
    expect(sheet()).toEqual(ALL.slice(2));
    expect(text(draw())).toContain('취소 중인 주문 1건은 뺐어요.');
  });
});

describe('라벨 크기', () => {
  const select = () =>
    findAll(
      draw(),
      (element) => Array.isArray(element.props.data) && 'onChange' in element.props,
    )[0];
  const choose = (value: string) =>
    (select().props.onChange as (event: unknown) => void)({ currentTarget: { value } });
  const type = (label: string, value: string) =>
    (
      findAll(draw(), (element) => element.props.label === label)[0].props.onChange as (
        value: string,
      ) => void
    )(value);
  const sheetSize = () =>
    findAll(draw(), (element) => element.type === LabelPrintSheet)[0].props.size;

  it('고른 크기를 기억해 다음에 열 때 쓴다', () => {
    choose('60x40');
    expect(sheetSize()).toEqual({ width: 60, height: 40 });
    harness.reset();
    draw();
    expect(sheetSize()).toEqual({ width: 60, height: 40 });
  });

  it('직접 적은 크기가 범위를 벗어나면 인쇄를 막고 기억하지 않는다', () => {
    choose('custom');
    type('가로 (mm)', '70');
    expect(sheetSize()).toEqual({ width: 70, height: 50 });
    type('가로 (mm)', '700');
    expect(text(draw())).toContain('가로는 30~110, 세로는 20~160 사이로 넣어 주세요.');
    expect(button('라벨 4장 인쇄').props.disabled).toBe(true);
    expect(button('첫 장만 시험 인쇄').props.disabled).toBe(true);
    expect(saved.get(LABEL_SETTINGS_STORAGE_KEY)).toContain('"width":70');
  });
});
