import {
  DETAIL_PACKAGE_MAX_BYTES,
  type DetailPackage,
  describeDetailPackageProblem,
  readDetailPackage,
} from '@greenhub/shared';

/**
 * 상세페이지 파일을 고르는 칸의 형식. 휴대폰의 드라이브 앱은 JSON을 다른 형식으로 알려 파일이 흐리게 나오고
 * 누를 수 없을 때가 있어 넓게 둔다. 맞는 파일인지는 내용으로 가린다.
 */
export const DETAIL_PACKAGE_ACCEPT = '.json,application/json,application/octet-stream,text/plain';

export const DETAIL_PACKAGE_FAILED_TITLE = '파일을 불러오지 못했어요';
/** 실패했을 때 늘 붙인다. 불러오기는 모두 되거나 하나도 바꾸지 않는다. */
export const DETAIL_PACKAGE_UNCHANGED = '바뀐 칸은 없어요.';
/** 예기치 못한 일로 멈췄을 때 */
export const DETAIL_PACKAGE_RETRY = '잠시 뒤 다시 시도해 주세요.';

export type DetailPackageFileResult =
  | { ok: true; value: DetailPackage }
  | { ok: false; message: string };

/** 고른 파일을 읽고 약속에 맞는지 검사한다. 너무 큰 파일은 열지 않는다. */
export async function readDetailPackageFile(
  file: Pick<File, 'size' | 'text'>,
): Promise<DetailPackageFileResult> {
  if (file.size > DETAIL_PACKAGE_MAX_BYTES) {
    return { ok: false, message: describeDetailPackageProblem({ reason: 'file-too-large' }) };
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, message: '파일을 열지 못했어요. 휴대폰에 내려받은 뒤 다시 골라 주세요.' };
  }
  const result = readDetailPackage(text);
  return result.ok
    ? result
    : { ok: false, message: describeDetailPackageProblem(result.problem) };
}

/** 꽃 이름이 같은지. 앞뒤 공백과 대소문자는 보지 않는다. 목록의 이름이 글자가 아니면 같은 것이 없다고 본다. */
export function isSameFlowerName(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** 파일에 적힌 꽃 이름. 상품명이 없으면 품종 이름을 쓴다. */
export function detailPackageName(value: DetailPackage): string | undefined {
  return value.product.name ?? value.variety.name;
}

const KST_TIME = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** 어느 꽃의 언제 만든 파일인지(한국 시각). 예: `리사(1월 11일 15:20에 만든 파일)` */
export function detailPackageTitle(value: DetailPackage): string {
  const made = `${KST_TIME.format(new Date(value.createdAt))}에 만든 파일`;
  const name = detailPackageName(value);
  return name ? `${name}(${made})` : `꽃 이름이 없는 파일(${made})`;
}

const UNKNOWN_SHOWN = 5;

/** 약속에 없는 칸을 넣지 않았다는 안내. 없으면 null. */
export function unknownFieldsMessage(fields: readonly string[]): string | null {
  if (fields.length === 0) return null;
  const shown = fields.slice(0, UNKNOWN_SHOWN).map((field) => field.slice(0, 40));
  const rest = fields.length - shown.length;
  return `셀러앱이 모르는 내용이라 넣지 않았어요: ${shown.join(', ')}${rest > 0 ? ` 외 ${rest}개` : ''}`;
}
