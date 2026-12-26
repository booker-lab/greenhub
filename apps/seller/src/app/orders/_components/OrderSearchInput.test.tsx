import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OrderSearchInput } from './OrderSearchInput';

const render = (serverSearchError: boolean) =>
  renderToStaticMarkup(
    <OrderSearchInput
      value="302호"
      onChange={() => {}}
      serverSearching={false}
      serverSearchError={serverSearchError}
      onRetry={() => {}}
    />,
  );

describe('주문 검색 칸', () => {
  it('서버 검색에 실패하면 아직 찾지 못했다고 하고 다시 찾기를 둔다', () => {
    const html = render(true);
    expect(html).toContain('연결이 안 돼 전화번호와 주소로는 아직 못 찾았어요.');
    expect(html).toContain('다시 찾기');
  });

  it('실패하지 않았으면 안내가 없다', () => {
    expect(render(false)).not.toContain('다시 찾기');
  });
});
