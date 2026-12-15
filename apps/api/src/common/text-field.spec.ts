import { textField } from './text-field';

describe('textField', () => {
  it('문자열·숫자·불리언·bigint는 String()과 같은 결과를 돌려준다', () => {
    expect(textField('store-1')).toBe('store-1');
    expect(textField('')).toBe('');
    expect(textField(0)).toBe('0');
    expect(textField(14)).toBe('14');
    expect(textField(Number.NaN)).toBe('NaN');
    expect(textField(false)).toBe('false');
    expect(textField(10n)).toBe('10');
  });

  it('값이 없으면 fallback을 돌려준다', () => {
    expect(textField(undefined)).toBe('');
    expect(textField(null)).toBe('');
    expect(textField(undefined, '-')).toBe('-');
    expect(textField(null, 'order-1')).toBe('order-1');
  });

  it('객체·배열·함수·심벌은 [object Object] 같은 기본 변환 대신 fallback을 돌려준다', () => {
    expect(textField({ id: 'store-1' })).toBe('');
    expect(textField(['store-1'])).toBe('');
    expect(textField(new Date(0))).toBe('');
    expect(textField(() => 'store-1')).toBe('');
    expect(textField(Symbol('store-1'))).toBe('');
    expect(textField({ toString: () => 'custom' }, '-')).toBe('-');
  });
});
