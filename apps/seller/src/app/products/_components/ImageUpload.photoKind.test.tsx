import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

// DOM 없이 컴포넌트가 돌려준 요소 트리를 훑어 핸들러를 호출한다(PickCriteriaSection 테스트와 같은 방식).
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => [initial, vi.fn()],
  useRef: (current: unknown) => ({ current }),
}));
vi.mock('@/app/providers', () => ({ useFirebaseReady: () => true }));

const { default: ImageUpload } = await import('./ImageUpload');

type Props = {
  children?: ReactNode;
  onClick?: () => void;
  'aria-label'?: string;
  value?: string;
  onChange?: (event: { currentTarget: { value: string } }) => void;
};

function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.children)];
}

function render(images: string[], photoByKind: Record<string, string>) {
  const onChange = vi.fn();
  const onPhotoByKindChange = vi.fn();
  const elements = collect(
    ImageUpload({
      storeId: 'store-1',
      images,
      onChange,
      photoByKind,
      onPhotoByKindChange,
      uploading: false,
      onUploadingChange: vi.fn(),
    }),
  );
  return {
    onChange,
    onPhotoByKindChange,
    selects: elements.filter((el) => el.props['aria-label']?.includes('무엇을 찍은 사진인가요?')),
    buttons: (text: string) =>
      elements.filter(
        (el) => el.type === 'button' && [el.props.children].flat().join('').trim() === text,
      ),
  };
}

describe('사진 올리기의 사진 종류', () => {
  it('사진마다 지금 종류를 보이고, 다른 사진이 쓰는 종류를 고르면 옮겨 온다', () => {
    const { selects, onChange, onPhotoByKindChange } = render(['a', 'b'], { whole: 'a' });
    expect(selects.map((el) => el.props.value)).toEqual(['whole', '']);
    selects[1].props.onChange?.({ currentTarget: { value: 'whole' } });
    expect(onPhotoByKindChange).toHaveBeenCalledWith({ whole: 'b' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('사진을 지우면 그 사진의 종류도 지운다', () => {
    const { buttons, onChange, onPhotoByKindChange } = render(['a', 'b'], {
      whole: 'a',
      closeup: 'b',
    });
    buttons('✕')[0].props.onClick?.();
    expect(onChange).toHaveBeenCalledWith(['b']);
    expect(onPhotoByKindChange).toHaveBeenCalledWith({ closeup: 'b' });
  });

  it('대표 사진을 바꿔 순서가 달라져도 종류는 그대로다', () => {
    const { buttons, onChange, onPhotoByKindChange } = render(['a', 'b'], { closeup: 'b' });
    buttons('대표 설정')[0].props.onClick?.();
    expect(onChange).toHaveBeenCalledWith(['b', 'a']);
    expect(onPhotoByKindChange).not.toHaveBeenCalled();
    expect(render(['b', 'a'], { closeup: 'b' }).selects[0].props.value).toBe('closeup');
  });
});
