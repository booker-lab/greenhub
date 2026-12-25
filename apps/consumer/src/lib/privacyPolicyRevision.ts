/**
 * 개인정보처리방침 현재 판의 시행일. 여기 한 곳만 고치면 방침 시행일·footer 개정 안내·직전 보관본의 적용 기간이
 * 함께 바뀐다(docs/specs/legal/consumer-legal-documents.md §11).
 *
 * 확정이 아니다. 게시 7일 뒤 시행이 원칙이라 2027-01-10까지 운영에 배포된다는 전제이고, 배포가 밀리면 다시 정한다.
 */
const EFFECTIVE_ON = '2027-01-17';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 시행 시각(한국 시간 0시) */
export const PRIVACY_EFFECTIVE_AT_MS = Date.parse(`${EFFECTIVE_ON}T00:00:00+09:00`);

function koreanDate(ms: number): { year: string; monthDay: string } {
  const [year, month, day] = new Date(ms + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
    .split('-');
  return { year: `${year}년`, monthDay: `${Number(month)}월 ${Number(day)}일` };
}

const effective = koreanDate(PRIVACY_EFFECTIVE_AT_MS);
const previousEnd = koreanDate(PRIVACY_EFFECTIVE_AT_MS - DAY_MS);

/** "2027년 1월 17일" */
export const PRIVACY_EFFECTIVE_DATE = `${effective.year} ${effective.monthDay}`;
/** "1월 17일" */
export const PRIVACY_EFFECTIVE_MONTH_DAY = effective.monthDay;
/** 직전 판이 적용되는 마지막 날: "2027년 1월 16일" */
export const PRIVACY_PREVIOUS_END_DATE = `${previousEnd.year} ${previousEnd.monthDay}`;

/**
 * 이용약관 현재 판의 시행일. 방침 개정판과 같은 배포로 나가므로 같은 날에 시행한다.
 * 약관만 따로 바꿀 때는 여기에 날짜를 따로 둔다.
 */
export const TERMS_EFFECTIVE_DATE = PRIVACY_EFFECTIVE_DATE;
export const TERMS_PREVIOUS_END_DATE = PRIVACY_PREVIOUS_END_DATE;
