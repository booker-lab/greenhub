import { readFileSync } from 'node:fs';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetailPackageImport } from './useDetailPackageImport';

const session = vi.hoisted(() => ({ role: 'seller' }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: session } }) }));
const useFirebaseReady = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/app/providers', () => ({ useFirebaseReady }));
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  // 버튼 부품은 함수로 직접 불러 요소를 훑으므로 그때만 쓰는 ref를 둔다.
  return { ...react, useRef: (current: unknown) => ({ current }) };
});

const { DetailPackageCard } = await import('./DetailPackageCard');
const { DetailPackageFileButton } = await import('../../../components/DetailPackageFileButton');

const state = (value: Partial<DetailPackageImport> = {}): DetailPackageImport => ({
  step: null,
  busy: false,
  failure: null,
  done: null,
  undone: false,
  asking: null,
  pick: vi.fn(),
  filledKeys: [],
  holdsUnsaved: () => false,
  confirm: vi.fn(),
  cancel: vi.fn(),
  stop: vi.fn(),
  undo: vi.fn(),
  clear: vi.fn(),
  ...value,
});
const draw = (value?: Partial<DetailPackageImport>) =>
  renderToStaticMarkup(<DetailPackageCard detailPackage={state(value)} />);
const done = {
  title: '리사(1월 11일 15:20에 만든 파일)',
  filled: ['사진 2장', '색상'],
  notes: ['품종 목록을 불러오지 못해서 품종은 고르지 않았어요.'],
  hasVarietyText: false,
};

describe('상세페이지 파일 카드', () => {
  beforeEach(() => {
    session.role = 'seller';
  });

  it('올리기 전에는 설명과 버튼만 보인다', () => {
    const html = draw();
    expect(html).toContain('파일 불러오기');
    expect(html).not.toContain('되돌리기');
    expect(html).not.toContain('role="alert"');
  });

  it('사진 칸이 없는 수정 화면에서도 올릴 수 있게 Firebase 로그인을 미리 해 둔다', () => {
    useFirebaseReady.mockClear();
    draw();
    expect(useFirebaseReady).toHaveBeenCalled();
  });

  it('올리는 동안에는 버튼을 막고 하는 일을 보인다', () => {
    const html = draw({ step: 'uploading', busy: true });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*사진 올리는 중/);
  });

  it('실패하면 이유와 바뀐 칸이 없음을 알린다', () => {
    const html = draw({ failure: { message: '사진 1장을 올리지 못했어요.', details: ['2번째 사진'] } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('사진 1장을 올리지 못했어요. 바뀐 칸은 없어요.');
    expect(html).toContain('<li>2번째 사진</li>');
  });

  it('끝나면 스크린리더가 읽는 자리에 파일과 채운 칸을 알린다', () => {
    const html = draw({ done });
    const status = html.slice(html.indexOf('role="status"'), html.indexOf('되돌리기'));
    expect(status).toContain('리사(1월 11일 15:20에 만든 파일)을 불러왔어요.');
    expect(status).toContain('채운 칸: 사진 2장, 색상');
    expect(status).toContain(done.notes[0]);
    expect(html).not.toContain('한마디');
    expect(html).not.toContain('품종 도감');
  });

  it('회차 한마디와 꽃 소개는 어디에 넣을지 알리고, 도감 링크는 관리자에게만 보인다', () => {
    const value = { done: { ...done, roundNote: '골라 올게요.', hasVarietyText: true } };
    const seller = draw(value);
    expect(seller).toContain('골라 올게요.');
    expect(seller).toContain('이번 회차 한마디 복사');
    expect(seller).toContain('품종 도감에 들어가요');
    expect(seller).not.toContain('href="/admin/varieties"');
    session.role = 'admin';
    expect(draw(value)).toContain('href="/admin/varieties"');
  });
});

type Props = {
  children?: ReactNode;
  type?: string;
  accept?: string;
  onChange?: (event: { target: { files: File[]; value: string } }) => void;
};
function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.children)];
}

describe('파일 고르기 버튼', () => {
  it('드라이브의 파일도 누를 수 있게 형식을 넓게 받고, 같은 파일을 다시 골라도 알린다', () => {
    const onPick = vi.fn();
    const input = collect(DetailPackageFileButton({ onPick, disabled: false })).find(
      (element) => element.props.type === 'file',
    );
    expect(input?.props.accept).toBe('.json,application/json,application/octet-stream,text/plain');
    const file = { name: '리사.json' } as File;
    const target = { files: [file], value: 'C:\\fakepath\\리사.json' };
    input?.props.onChange?.({ target });
    expect(onPick).toHaveBeenCalledWith(file);
    expect(target.value).toBe('');
    input?.props.onChange?.({ target: { files: [], value: '' } });
    expect(onPick).toHaveBeenCalledOnce();
  });
});

it('카드는 사진 칸보다 앞에 둔다', () => {
  const form = readFileSync(new URL('./ProductForm.tsx', import.meta.url), 'utf8');
  expect(form.indexOf('<DetailPackageCard')).toBeGreaterThan(0);
  expect(form.indexOf('<DetailPackageCard')).toBeLessThan(form.indexOf('<ProductBasicSection'));
});
