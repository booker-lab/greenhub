import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DataTable } from './DataTable';
import { PillTabs } from './PillTabs';
import { StatusChip } from './StatusChip';
import { TodoCard } from './TodoCard';

const wide = vi.hoisted(() => ({ value: false }));
vi.mock('@/hooks/useIsWide', () => ({ useIsWide: () => wide.value }));

const table = () =>
  renderToStaticMarkup(
    <DataTable
      groups={[
        { key: 'a', label: '오늘', rows: ['꽃'] },
        { key: 'b', rows: ['화분'] },
      ]}
      rowKey={(row) => row}
      columns={[
        { key: 'name', label: '이름', cell: (row) => row },
        { key: 'open', label: '열기', srOnly: true, cell: () => '보기' },
      ]}
      caption="목록"
      renderCard={(row) => <p>{row} 카드</p>}
    />,
  );

describe('DataTable', () => {
  it('좁은 화면은 카드만 그린다', () => {
    wide.value = false;
    const html = table();
    expect(html).not.toContain('<table');
    expect(html).toContain('꽃 카드');
    expect(html).toContain('오늘</h2>');
  });

  it('PC는 표만 그리고 묶음 제목은 줄 머리로 둔다', () => {
    wide.value = true;
    const html = table();
    expect(html).not.toContain('카드');
    expect(html).toContain('<caption class="sr-only">목록</caption>');
    expect(html.match(/scope="col"/g)).toHaveLength(2);
    expect(html.match(/scope="rowgroup"/g)).toHaveLength(1);
  });
});

describe('업무 화면 부품', () => {
  it('탭은 고른 항목을 글자색 말고 aria-pressed로도 알리고, 모르는 건수는 그리지 않는다', () => {
    const html = renderToStaticMarkup(
      <PillTabs
        ariaLabel="상태"
        tabs={[
          { key: 'a', label: '할 일', count: 0 },
          { key: 'b', label: '끝난 주문' },
        ]}
        value="a"
        onChange={() => {}}
      />,
    );
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('>0</span>');
    expect(html).toContain('끝난 주문</button>');
  });

  it('할 일 카드의 단계 막대는 지금 단계를 말로도 알린다', () => {
    const html = renderToStaticMarkup(
      <TodoCard steps={['마감', '구매', '포장', '배송']} step={2} title="꽃 사기" />,
    );
    expect(html).toContain('aria-label="4단계 중 2단계 구매"');
  });

  it('상태 칩은 글자를 넣는다', () => {
    expect(renderToStaticMarkup(<StatusChip tone="problem">배송 보류</StatusChip>)).toContain(
      '배송 보류',
    );
  });
});
