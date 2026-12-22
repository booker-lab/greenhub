import type { Variety } from '@greenhub/shared';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VarietiesTable } from './VarietiesTable';

const base: Variety = {
  id: 'v-1',
  name: '만천홍',
  category: 'orchid',
  subCategory: 'phalaenopsis',
  flowerSize: 'medium',
  plantSize: 'medium',
  availableStemTypes: ['외대'],
  hasFragrance: false,
  fragranceLevel: 'none',
  bloomDuration: '60~90일',
  careLevel: 'easy',
  typicalColors: ['핑크'],
  notes: '',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function render(overrides: Partial<ComponentProps<typeof VarietiesTable>> = {}) {
  return renderToStaticMarkup(
    <VarietiesTable
      varieties={[base, { ...base, id: 'v-2', name: '몬스테라', category: 'foliage', intro: '큰 잎' }]}
      loading={false}
      error={null}
      selectedId={null}
      onSelect={() => {}}
      onRetry={() => {}}
      {...overrides}
    />,
  );
}

describe('VarietiesTable', () => {
  it('품종 이름·분류·도감 작성 여부를 보여 주고 고른 품종을 표시한다', () => {
    const html = render({ selectedId: 'v-2' });
    expect(html).toContain('만천홍');
    expect(html).toContain('난 · phalaenopsis');
    expect(html).toContain('도감 미작성');
    expect(html).toContain('몬스테라');
    expect(html).toContain('관엽');
    expect(html).toContain('도감 작성됨');
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });

  it('조회 실패는 빈 목록과 구분해 다시 조회를 보여 준다', () => {
    const failed = render({ error: '품종 목록 조회 중 오류 발생' });
    expect(failed).toContain('품종 목록을 불러오지 못했습니다.');
    expect(failed).toContain('품종 목록 조회 중 오류 발생');
    expect(failed).toContain('다시 조회');
    expect(failed).not.toContain('등록된 품종이 없어요.');
  });

  it('불러오는 중과 성공 0건을 구분한다', () => {
    expect(render({ loading: true })).toContain('품종 목록을 불러오는 중...');
    expect(render({ varieties: [] })).toContain('등록된 품종이 없어요.');
  });
});
