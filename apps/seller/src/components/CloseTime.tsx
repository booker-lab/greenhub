import { formatDayTime, midnightText } from '../lib/today-stage';

/** 주문 마감 시각. 자정이면 손님 화면이 읽는 말을 덧붙인다. 예: "1월 25일 (월) 00:00 (일요일 밤 12시)". */
export function CloseTime({ value }: { value: string }) {
  const night = midnightText(value);
  return (
    <>
      <span className="whitespace-nowrap">{formatDayTime(value)}</span>
      {night && (
        <>
          {' '}
          <span className="whitespace-nowrap">({night})</span>
        </>
      )}
    </>
  );
}
