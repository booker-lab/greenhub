import { isNightNoticeTime } from '@greenhub/shared';
import { useSyncExternalStore } from 'react';

const isNightNow = () => isNightNoticeTime(Date.now());
const idle = () => () => {};

/** 1초마다 부른다. 휴대폰이 잠들었다 깨도 1초 안에 다시 본다. */
export function everySecond(onTick: () => void): () => void {
  const timer = setInterval(onTick, 1_000);
  return () => clearInterval(timer);
}

/** 배송 시작 확인 창이 열려 있는 동안 밤 시간(21:00~07:00)이 시작되거나 끝나면 화면을 다시 그린다. */
export function useNightNoticeRefresh(opened: boolean): void {
  useSyncExternalStore(opened ? everySecond : idle, isNightNow, () => false);
}
