import { describe, expect, it, vi } from 'vitest';
import { closeWhenIdle } from './dialog-close';

describe('확인 창 닫기', () => {
  it('처리 중에는 닫지 않고, 끝나면 닫는다', () => {
    const onClose = vi.fn();
    closeWhenIdle(true, onClose)(false);
    closeWhenIdle(false, onClose)(true);
    expect(onClose).not.toHaveBeenCalled();
    closeWhenIdle(false, onClose)(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
