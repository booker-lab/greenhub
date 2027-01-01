// 휴대폰 미리보기에서 fixture에 날짜로 박힌 자료를 오늘 무렵으로 옮긴다(실제 시계로 돌아 그대로 두면 모두 "몇 달 전"이 된다).
// 회차 요일(화요일 배송)이 유지되게 주 단위로만 옮긴다. 응답 글자에서 아래 세 모양만 바꾼다.
//   2026-10-06, 20261001-000004(주문번호), 10월 6일
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** 기준일 앞뒤로 이만큼만 옮긴다. 지금 시각으로 만든 날짜와 오래전 가입일은 그대로 둔다. */
const RANGE_DAYS = 30;

const pad = (n) => String(n).padStart(2, '0');

export function shiftFixedDates(text, base, now = Date.now()) {
  const baseMs = Date.parse(base);
  const today = Math.floor((now + KST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const shift = Math.round((today - baseMs) / DAY_MS / 7) * 7 * DAY_MS;
  const move = (year, month, day) => {
    const ms = Date.UTC(year, month - 1, day);
    return Math.abs(ms - baseMs) <= RANGE_DAYS * DAY_MS ? new Date(ms + shift) : null;
  };
  const year = new Date(baseMs).getUTCFullYear();
  return text
    .replace(/\b(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (all, y, m, d) => {
      const date = move(+y, +m, +d);
      return date ? date.toISOString().slice(0, 10) : all;
    })
    .replace(/\b(\d{4})(\d{2})(\d{2})-(\d{6})\b/g, (all, y, m, d, no) => {
      const date = move(+y, +m, +d);
      return date
        ? `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${no}`
        : all;
    })
    .replace(/(?<!\d)(\d{1,2})월 (\d{1,2})일/g, (all, m, d) => {
      const date = move(year, +m, +d);
      return date ? `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일` : all;
    });
}
