import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
  VARIETY_OCCASION_LABELS,
  type Variety,
} from '@greenhub/shared';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VarietyEditor } from './VarietyEditor';

const variety: Variety = {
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

function render(overrides: Partial<ComponentProps<typeof VarietyEditor>> = {}) {
  return renderToStaticMarkup(
    <VarietyEditor
      variety={variety}
      form={{
        intro: '진분홍 호접란입니다.',
        careGuide: { watering: '7~10일에 한 번', light: '밝은 창가', temperature: '18~25℃' },
        occasions: ['parents', 'celebration'],
      }}
      saving={false}
      error={null}
      onIntroChange={() => {}}
      onCareChange={() => {}}
      onToggleOccasion={() => {}}
      onSave={() => {}}
      {...overrides}
    />,
  );
}

describe('VarietyEditor', () => {
  it('소개·키우는 법 3칸·이럴 때 좋아요 칸을 그린다', () => {
    const html = render();
    for (const label of ['품종 소개', '키우는 법', '물 주기', '빛', '온도', '이럴 때 좋아요']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('진분홍 호접란입니다.');
    expect(html).toContain('난 · phalaenopsis');
    for (const occasion of VARIETY_OCCASIONS) {
      expect(html).toContain(VARIETY_OCCASION_LABELS[occasion]);
    }
  });

  it('입력칸에 UTF-16 기준 maxLength를 두지 않고, 고른 쓰임새만 눌린 상태다', () => {
    const html = render();
    expect(html).not.toContain('maxLength=');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toContain('7~10일에 한 번');
    expect(html).toContain('18~25℃');
  });

  it('글자 수는 이모지를 한 글자로 세어 보여 준다', () => {
    const html = render({
      form: {
        intro: '가🌹',
        careGuide: { watering: '나🌹', light: '', temperature: '' },
        occasions: [],
      },
    });
    expect(html).toContain(`2/${VARIETY_INTRO_MAX_LENGTH}`);
    expect(html).toContain(`2/${VARIETY_CARE_TEXT_MAX_LENGTH}`);
    expect(html).toContain(`0/${VARIETY_CARE_TEXT_MAX_LENGTH}`);
    expect(html).not.toContain('3/');
  });

  it('저장 중에는 버튼을 끄고, 저장 오류를 알린다', () => {
    const saving = render({ saving: true });
    expect(saving).toContain('저장 중...');
    expect(saving).toMatch(/<button[^>]*disabled/);

    const failed = render({ error: '서버 오류' });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('서버 오류');
    expect(failed).toContain('입력 내용은 그대로');
  });
});
