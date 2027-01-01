/**
 * 문구 택(화분에 다는 3D 출력 명찰)에 새길 글의 공통 규칙(2027-01-01 사용자 결정).
 * 택은 상품의 유료 옵션이고, 고른 화분마다 큰 줄과 작은 줄을 받는다. 손님 앱의 입력 안내와 API 검증이 같이 쓴다.
 */

/** 화분 하나의 택에 새길 글. 작은 줄이 없으면 빈 문자열이다. */
export interface TagText {
  main: string
  sub: string
}

/** 큰 줄 최대 글자 수. 글자 폭 75mm인 택에서 한글 10자가 약 15mm 크기로 들어간다. */
export const TAG_TEXT_MAIN_MAX_LENGTH = 10
/** 작은 줄 최대 글자 수(띄어쓰기 포함). 한글 약 7mm 크기다. */
export const TAG_TEXT_SUB_MAX_LENGTH = 20

export type TagLine = keyof TagText

export const TAG_LINE_LABELS: Record<TagLine, string> = { main: '큰 줄', sub: '작은 줄' }

export const TAG_LINE_MAX_LENGTHS: Record<TagLine, number> = {
  main: TAG_TEXT_MAIN_MAX_LENGTH,
  sub: TAG_TEXT_SUB_MAX_LENGTH,
}

/**
 * 택 글꼴(나눔손글씨 펜)에 있는 글자. 글꼴에 없는 글자(하트·별·가운뎃점·한자·이모지 등)는 빈 네모로 출력되므로 받지 않는다.
 * 한글 완성자와 자모, ASCII, 휴대폰 자판이 넣는 둥근 따옴표, 자주 쓰는 기호 몇 개만 둔다.
 */
const SUPPORTED_TAG_CHARACTER = /^[\uAC00-\uD7A3\u3131-\u3163\u0020-\u007E“”‘’×°℃№㈜]$/u

/** 글꼴에는 없지만 뜻이 같은 글자로 바꿔 받을 수 있는 기호. */
const TAG_CHARACTER_REPLACEMENTS: ReadonlyArray<[RegExp, string]> = [
  [/…/g, '...'],
  [/[–—−]/g, '-'],
  [/[～〜]/g, '~'],
  [/′/g, "'"],
  [/″/g, '"'],
]

/**
 * 한 줄로 정리한 택 글. 보이지 않는 글자를 지우고, 나눠진 한글(NFD)을 합치고, 줄바꿈과 이어진 공백을 한 칸으로 만든다.
 * 글자 수와 받을 수 있는 글자는 이 결과로 센다.
 */
export function normalizeTagLine(value: string): string {
  let text = value
    // 자모 사이에 낀 보이지 않는 글자가 합치기를 막으므로 먼저 지운다.
    .replace(/[\p{Cf}\p{Variation_Selector}]/gu, '')
    .normalize('NFC')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    // 전각 영문·숫자·기호를 반각으로 바꾼다.
    .replace(/[\uFF01-\uFF5D]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
  for (const [pattern, replacement] of TAG_CHARACTER_REPLACEMENTS) {
    text = text.replace(pattern, replacement)
  }
  return text.trim()
}

export type TagLineProblem =
  | { kind: 'empty' }
  | { kind: 'too_long'; maxLength: number }
  | { kind: 'unsupported'; characters: string[] }

/** 택 한 줄에서 고칠 점. 없으면 null. 작은 줄은 비워도 된다. */
export function tagLineProblem(line: TagLine, value: string): TagLineProblem | null {
  const characters = Array.from(normalizeTagLine(value))
  if (characters.length === 0) return line === 'main' ? { kind: 'empty' } : null
  const unsupported = characters.filter((character) => !SUPPORTED_TAG_CHARACTER.test(character))
  if (unsupported.length > 0) {
    return { kind: 'unsupported', characters: [...new Set(unsupported)] }
  }
  const maxLength = TAG_LINE_MAX_LENGTHS[line]
  return characters.length > maxLength ? { kind: 'too_long', maxLength } : null
}

/** 손님에게 보일 말. 입력 칸과 API 오류가 같은 말을 쓴다. */
export function tagLineProblemMessage(line: TagLine, problem: TagLineProblem): string {
  if (problem.kind === 'empty') return `택 문구의 ${TAG_LINE_LABELS[line]}을 적어 주세요.`
  if (problem.kind === 'too_long') {
    return `택 문구의 ${TAG_LINE_LABELS[line]}은 ${problem.maxLength}자까지 쓸 수 있어요.`
  }
  return `택에 새길 수 없는 글자가 있어요: ${problem.characters.join(' ')} 한글, 영어, 숫자와 기본 기호로 적어 주세요.`
}

/** 문구를 받는 선택지가 옵션 묶음 두 개 이상에 있을 때의 안내. 판매자 화면과 API가 같은 말을 쓴다. */
export const TAG_TEXT_GROUP_CONFLICT_MESSAGE =
  '택 문구를 받는 선택지는 옵션 묶음 하나에만 둘 수 있어요.'

/**
 * 문구를 받는 선택지(asksTagText)가 옵션 묶음 두 개 이상에 있는지. 묶음마다 하나씩 고르므로 두 묶음에 두면
 * 택 값은 두 번 받고 문구는 한 벌만 받는다. 한 묶음 안에 여러 개는 괜찮다.
 */
export function hasTagTextGroupConflict(
  options: ReadonlyArray<{ choices: ReadonlyArray<{ asksTagText?: boolean }> }>,
): boolean {
  return options.filter(({ choices }) => choices.some((choice) => choice.asksTagText)).length > 1
}

/** 저장된 값에서 택 글을 읽는다. 모양이 다르면 빈 배열이다. 순서가 화분 순서라 일부만 읽지 않는다. */
export function readTagTexts(value: unknown): TagText[] {
  if (!Array.isArray(value)) return []
  const texts: TagText[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return []
    const { main, sub } = entry as { main?: unknown; sub?: unknown }
    if (typeof main !== 'string' || main === '') return []
    texts.push({ main, sub: typeof sub === 'string' ? sub : '' })
  }
  return texts
}
