import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown> }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@greenhub/ui/components/select', () => ({ Select: () => null }));
vi.mock('@/lib/api-base-url', () => ({ getApiBaseUrl: () => 'http://api.local' }));
vi.mock('@/lib/api', () => import('../../../lib/api'));
vi.mock('@/lib/use-token-ref', () => import('../../../lib/use-token-ref'));
vi.mock('@/components/form-parts', () => import('../../../components/form-parts'));
vi.mock('@/components/StateViews', () => import('../../../components/StateViews'));

const { default: VarietySelector } = await import('./VarietySelector');

const VARIETY = { id: 'v-1', name: '만천홍', subCategory: 'phalaenopsis' };
const EMPTY = '등록된 품종이 없습니다';
const FAILED = '품종을 불러오지 못했어요';
const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

type Drawn = ReactElement<{
  onRetry?: () => void;
  children?: ReactElement<{ value?: string | null; onValueChange?: (id: string | null) => void }>;
}>;

/** 폼처럼 고른 품종을 들고 있으면서 칸을 그린다. */
function openField(varietyId = '') {
  const form = { category: 'orchid', varietyId };
  const draw = () =>
    harness.render(() =>
      VarietySelector({
        category: form.category,
        value: form.varietyId,
        onChange: (id) => {
          form.varietyId = id;
        },
        token: 'token-1',
      }),
    ) as Drawn;
  const settle = async () => {
    draw();
    await new Promise((resolve) => setTimeout(resolve));
    return draw();
  };
  return { form, draw, settle };
}

beforeEach(() => {
  harness.reset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('품종 고르기', () => {
  it('읽는 중에는 불러오는 중이라고 하고, 정말 0건일 때만 없다고 한다', async () => {
    reply([]);
    const field = openField();
    const loading = renderToStaticMarkup(field.draw());
    expect(loading).toContain('불러오는 중');
    expect(loading).not.toContain(EMPTY);
    expect(renderToStaticMarkup(await field.settle())).toContain(EMPTY);
  });

  it.each([
    ['연결이 끊기면', () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
    ['응답이 200이 아니면', () => reply([], 500)],
    ['응답이 배열이 아니면', () => reply({ items: [] })],
  ])('%s 없다고 하지 않고 다시 시도를 둔다', async (_name, answer) => {
    answer();
    const html = renderToStaticMarkup(await openField().settle());
    expect(html).toContain(FAILED);
    expect(html).toContain('다시 시도');
    expect(html).not.toContain(EMPTY);
  });

  it('읽지 못한 동안에도 고른 품종이 폼에 남고, 다시 읽으면 그 품종이 골라져 있다', async () => {
    reply({}, 500);
    const field = openField('v-1');
    const failed = await field.settle();
    expect(renderToStaticMarkup(failed)).toContain(FAILED);
    expect(field.form.varietyId).toBe('v-1');

    reply([VARIETY]);
    failed.props.onRetry?.();
    expect(renderToStaticMarkup(field.draw())).toContain('불러오는 중');
    expect(field.form.varietyId).toBe('v-1');

    const loaded = await field.settle();
    expect(loaded.props.children?.props.value).toBe('v-1');
    expect(field.form.varietyId).toBe('v-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('카테고리를 바꾸면 새 목록을 읽을 때까지 이전 목록을 보이지 않는다', async () => {
    reply([VARIETY]);
    const field = openField();
    await field.settle();
    reply([]);
    field.form.category = 'foliage';
    expect(renderToStaticMarkup(field.draw())).toContain('불러오는 중');
    expect(renderToStaticMarkup(await field.settle())).toContain(EMPTY);
  });
});
