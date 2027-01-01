import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// AdminVarietiesClient는 '@/' alias를 사용하므로 vitest에서 직접 import할 수 없다.
// 화면 배선(PATCH 경로·도감 칸만 전송·저장 후 목록 재조회)은 소스로 고정하고,
// 입력 정리·payload·검증은 _lib.test.ts, 표시는 컴포넌트 테스트가 소유한다.
const source = readFileSync(new URL('./_client.tsx', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');

describe('AdminVarietiesClient 배선', () => {
  it('품종 목록을 불러오고 조회 실패를 표로 넘긴다', () => {
    expect(source).toContain("() => '/varieties'");
    expect(source).toContain('useAdminList<Variety>');
    expect(source).toContain('<VarietiesTable');
    expect(source).toContain('error={error}');
    expect(source).toContain('onRetry={reload}');
  });

  it('저장은 도감 칸만 PATCH하고, 검증·정리한 payload를 보낸다', () => {
    expect(source).toContain('validateVarietyDogam(form)');
    expect(source).toMatch(/\/varieties\/\$\{encodeURIComponent\(selected\.id\)\}/);
    expect(source).toContain("method: 'PATCH'");
    expect(source).toContain('body: JSON.stringify(validated.payload)');
    // 폼 전체나 다른 품종 속성을 함께 보내지 않는다.
    expect(source).not.toMatch(/JSON\.stringify\((form|selected|variety)\b/);
  });

  it('저장 후 목록을 다시 읽고 실패해도 입력을 지우지 않는다', () => {
    expect(source).toContain('await reload()');
    expect(source).toContain('setSaveError');
    expect(source).not.toContain('setForm(null)');
    expect(source).not.toContain('window.confirm');
    expect(source).toContain('failure instanceof ApiError');
  });

  it('쓰던 글이 있으면 다른 품종을 고르거나 화면을 떠나기 전에 묻는다', () => {
    expect(source).toContain('useLeaveGuard(hasVarietyDogamEdits(form, savedForm))');
    expect(source).toMatch(/guard\.leave\(\(\) => \{\s+setSelectedId\(variety\.id\)/);
    expect(source).toContain('{guard.dialog}');
  });

  it('품종을 고르면 화면 밖에 있던 편집 칸으로 옮겨 보인다', () => {
    expect(source).toContain('ref={editorRef}');
    expect(source).toMatch(/editor\.scrollIntoView\([^)]*\);\s+\}, \[selectedId\]\);/);
  });

  it('저장하는 사이 다른 품종을 골랐으면 늦게 온 결과로 그 칸을 채우지 않는다', () => {
    expect(source).toContain('if (selectedIdRef.current === selected.id) fillForm(saved);');
  });

  it('파일로 채울 때도 나가기 확인을 거치고, 저장하거나 다른 품종을 고르면 되돌리기를 없앤다', () => {
    expect(source).toContain('leave: guard.leave');
    expect(source).toContain('onPick={detailPackage.pick}');
    expect(source).toContain('disabled={loading || error !== null || saving || detailPackage.reading}');
    expect(source).toMatch(/if \(selectedIdRef\.current === selected\.id\) fillForm\(saved\);\s+detailPackage\.clear\(\);/);
    expect(source).toContain('detailPackage.clear(stopped);');
  });

  it('페이지는 클라이언트를 동적 로드한다', () => {
    expect(pageSource).toContain("import('./_client')");
  });
});
