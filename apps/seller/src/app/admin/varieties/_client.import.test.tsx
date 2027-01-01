import type { Variety } from '@greenhub/shared';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import type { VarietyDogamForm } from './_lib';

// 파일 불러오기와 저장이 겹치는 순서를 보려고 화면을 통째로 돌린다(DOM 없이 요소 트리를 훑는다).
const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  list: { items: [] as unknown[], reload: async () => {} },
  apiJson: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/components/AppToaster', () => ({ notify: vi.fn() }));
vi.mock('@/components/DetailPackageFileButton', () => ({ DetailPackageFileButton: () => null }));
vi.mock('@/components/useLeaveGuard', () => ({
  useLeaveGuard: () => ({ leave: (action: () => void) => action(), dialog: null }),
}));
vi.mock('@/hooks/useAdmin', () => ({
  useAdminList: () => ({ ...mocks.list, loading: false, error: null, token: 'token' }),
}));
vi.mock('@/lib/api', () => ({ ApiError: class extends Error {}, apiJson: mocks.apiJson }));
vi.mock('@/lib/detail-package-file', () => import('../../../lib/detail-package-file'));

const { default: AdminVarietiesClient } = await import('./_client');
const { VarietyEditor } = await import('./_components/VarietyEditor');
const { VarietiesTable } = await import('./_components/VarietiesTable');
const { DetailPackageFileButton } = await import('@/components/DetailPackageFileButton');

type Props = Record<string, unknown> & { children?: ReactNode; action?: ReactNode };
function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.action), ...collect(element.props.children)];
}
/** 화면을 그리고 그 안의 부품이 받은 값을 돌려준다. */
const part = <T,>(type: unknown) => {
  const element = collect(harness.render(() => AdminVarietiesClient())).find((el) => el.type === type);
  return element?.props as T;
};
const editor = () =>
  part<{
    form: VarietyDogamForm;
    saveDisabled: boolean;
    onIntroChange: (v: string) => void;
    onCareChange: (field: string, v: string) => void;
    onSave: () => Promise<void>;
  }>(VarietyEditor);
const select = (variety: Variety) =>
  part<{ onSelect: (variety: Variety) => void }>(VarietiesTable).onSelect(variety);
const button = () =>
  part<{ onPick: (file: File) => Promise<void>; disabled: boolean }>(DetailPackageFileButton);

const LISA = { id: 'v-lisa', name: '리사', intro: '옛 소개', careGuide: { light: '옛 빛' } } as Variety;
const ROSE = { id: 'v-rose', name: '장미' } as Variety;
const PACKAGE = JSON.stringify({
  format: 'greenlove.detail-package',
  version: 1,
  createdAt: '2027-01-11T15:20:00+09:00',
  variety: { name: '리사', intro: '파일 소개' },
  photos: [{ kind: 'whole', base64: '/9j/wAALCAABAAEBAREA/9k=' }],
});
const file = (text: () => Promise<string>) => ({ size: 1, text }) as File;

describe('품종 도감의 파일 불러오기와 저장이 겹칠 때', () => {
  beforeEach(() => {
    harness.reset();
    // 저장은 됐지만 목록을 다시 읽지 못한 때처럼 목록은 옛 값 그대로다.
    mocks.list = { items: [ROSE, LISA], reload: async () => {} };
    mocks.apiJson.mockReset().mockImplementation(async (_path, _token, options) => ({
      ...LISA,
      ...JSON.parse(options.body),
    }));
    vi.stubGlobal('window', { innerHeight: 800 });
  });

  it('파일을 읽는 동안에는 저장 버튼을 막고, 그래도 저장이 끝나면 저장 전 글로 돌아가지 않는다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    let finish: (text: string) => void = () => {};
    const text = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const { onSave } = editor();
    const picking = button().onPick(file(() => text));
    expect(editor().saveDisabled).toBe(true);
    await onSave();
    editor();
    finish(PACKAGE);
    await picking;
    expect(editor().form).toMatchObject({ intro: '옛 소개', careGuide: { light: '새 빛' } });
  });

  it('목록을 다시 읽지 못했어도 파일에 없는 칸은 방금 저장한 값이다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    await editor().onSave();
    await button().onPick(file(async () => PACKAGE));
    expect(editor().form).toMatchObject({ intro: '파일 소개', careGuide: { light: '새 빛' } });
    // 다른 품종에 갔다가 파일로 돌아와도 같다.
    select(ROSE);
    await button().onPick(file(async () => PACKAGE));
    expect(editor().form).toMatchObject({ intro: '파일 소개', careGuide: { light: '새 빛' } });
  });
});
