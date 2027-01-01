import {
  normalizeTagLine,
  TAG_LINE_MAX_LENGTHS,
  type TagLine,
  type TagText,
  tagLineProblem,
  tagLineProblemMessage,
} from '@greenhub/shared';

/**
 * 결제 화면의 "택에 새길 문구" 입력값(2027-01-01 사용자 결정). 문구 택을 고른 상품은 화분마다 큰 줄과 작은 줄을 받는다.
 * 글의 규칙(글자 수, 받을 수 있는 글자)은 @greenhub/shared tag-text가 정하고, 여기서는 어느 화분의 글인지만 다룬다.
 */

const TAG_LINES: readonly TagLine[] = ['main', 'sub'];
const EMPTY_TEXT: TagText = { main: '', sub: '' };

/** 적은 그대로의 글(정리하지 않은 글). 회차 상품마다 화분 순서로 둔다. */
export interface TagTextInput {
  /** 켜면 shared 한 벌을 모든 화분에 쓴다. 화분마다 적은 글은 pots에 그대로 둔다. */
  sameForAll: boolean;
  /** 모든 화분에 함께 쓰는 글. 켠 동안에만 있고 어느 화분의 것도 아니라, 순서나 수량이 바뀌어도 그대로다. */
  shared?: TagText;
  /** shared를 켤 때 택을 단 회차 상품. 달라지면 다른 상품에 새겨지지 않게 글을 모두 비운다(fitTagTextInput). */
  sharedFor?: string[];
  pots: Record<string, TagText[]>;
}

export const EMPTY_TAG_TEXT_INPUT: TagTextInput = { sameForAll: false, pots: {} };

/** 문구를 받을지 정하는 데 필요한 장바구니 줄의 칸. */
export interface TagTextItem {
  roundItemId?: string;
  name: string;
  quantity: number;
  asksTagText?: boolean;
}

export interface TagPot {
  key: string;
  roundItemId: string;
  /** 이 상품의 몇 번째 화분인지(0부터). */
  index: number;
  label: string;
  text: TagText;
}

/** 문구를 받을 화분을 장바구니 순서로. 택을 고른 상품이 없으면 비어 있다. */
export function tagPots(items: readonly TagTextItem[], input: TagTextInput): TagPot[] {
  return items.flatMap(({ roundItemId, name, quantity, asksTagText }) =>
    asksTagText && roundItemId
      ? Array.from({ length: quantity }, (_, index) => ({
          key: `${roundItemId}:${index}`,
          roundItemId,
          index,
          label: quantity > 1 ? `${name} ${index + 1}번째 화분` : name,
          text: input.pots[roundItemId]?.[index] ?? EMPTY_TEXT,
        }))
      : [],
  );
}

/** 화면에 보일 묶음. "모든 화분에 같은 문구로"를 켰으면 함께 쓰는 글 한 묶음만 보인다. */
export function shownTagPots(pots: TagPot[], input: TagTextInput): TagPot[] {
  const [first] = pots;
  if (!input.sameForAll || !first) return pots;
  return [
    {
      ...first,
      label: pots.length > 1 ? `화분 ${pots.length}개 모두` : first.label,
      text: input.shared ?? EMPTY_TEXT,
    },
  ];
}

/** 문구 택을 단 회차 상품. 순서와 상관없이 비교하도록 정렬한다. */
function taggedItemIds(items: readonly TagTextItem[]): string[] {
  return items
    .flatMap(({ roundItemId, asksTagText }) => (asksTagText && roundItemId ? [roundItemId] : []))
    .sort();
}

function withPotText(input: TagTextInput, pot: TagPot, text: TagText): TagTextInput {
  const saved = input.pots[pot.roundItemId] ?? [];
  const texts = Array.from({ length: Math.max(saved.length, pot.index + 1) }, (_, index) =>
    index === pot.index ? text : (saved[index] ?? EMPTY_TEXT),
  );
  return { ...input, pots: { ...input.pots, [pot.roundItemId]: texts } };
}

/** 화면에 보인 묶음의 한 줄을 고친다. 같은 문구로 쓰는 동안에는 함께 쓰는 글을 고친다. */
export function writeTagLine(
  input: TagTextInput,
  pot: TagPot,
  line: TagLine,
  value: string,
): TagTextInput {
  const text = { ...pot.text, [line]: value };
  return input.sameForAll ? { ...input, shared: text } : withPotText(input, pot, text);
}

/**
 * 같은 문구로 쓰기를 켜고 끈다. 켜면 첫 화분의 글로 시작한다. 끄면 함께 쓰던 글을 첫 화분과 아직 아무것도 적지 않은
 * 화분에 넣고, 따로 적어 둔 다른 화분의 글은 그대로 둔다.
 */
export function setSameForAll(
  items: readonly TagTextItem[],
  input: TagTextInput,
  sameForAll: boolean,
): TagTextInput {
  const pots = tagPots(items, input);
  const [first] = pots;
  if (sameForAll) {
    const shared = first?.text ?? EMPTY_TEXT;
    return { ...input, sameForAll, shared, sharedFor: taggedItemIds(items) };
  }
  const { shared = EMPTY_TEXT, pots: own } = input;
  return pots
    .filter(({ text }, index) => index === 0 || (!text.main && !text.sub))
    .reduce<TagTextInput>((current, pot) => withPotText(current, pot, shared), {
      sameForAll,
      pots: own,
    });
}

const cleanText = ({ main, sub }: TagText): TagText => ({
  main: normalizeTagLine(main),
  sub: normalizeTagLine(sub),
});

/**
 * 되살린 글을 지금 장바구니에 맞추고 새겨질 글로 정리한다. 화분 수가 줄었으면 남은 화분의 글만 남긴다.
 * 함께 쓰는 글은 켤 때와 택을 단 상품이 같을 때만 쓴다. 다르면 숨어 있던 화분마다의 글까지 모두 비운다.
 */
export function fitTagTextInput(items: readonly TagTextItem[], input: TagTextInput): TagTextInput {
  const { sameForAll, shared, sharedFor } = input;
  if (sameForAll && (!shared || sharedFor?.join() !== taggedItemIds(items).join())) {
    return EMPTY_TAG_TEXT_INPUT;
  }
  const pots: Record<string, TagText[]> = {};
  for (const { roundItemId, quantity, asksTagText } of items) {
    const texts = roundItemId && asksTagText ? input.pots[roundItemId] : undefined;
    if (roundItemId && texts) pots[roundItemId] = texts.slice(0, quantity).map(cleanText);
  }
  return sameForAll && shared
    ? { sameForAll, shared: cleanText(shared), sharedFor, pots }
    : { sameForAll: false, pots };
}

/**
 * 주문에 실을 글: 회차 상품마다 화분 순서로 정리한 글. 고칠 점이 하나라도 있으면 null(결제를 막는다).
 * 택을 고른 상품이 없으면 빈 객체다.
 */
export function tagTextPayload(
  items: readonly TagTextItem[],
  input: TagTextInput,
): Record<string, TagText[]> | null {
  const pots = tagPots(items, input);
  const shown = shownTagPots(pots, input);
  if (shown.some(({ text }) => TAG_LINES.some((line) => tagLineProblem(line, text[line])))) {
    return null;
  }
  const payload: Record<string, TagText[]> = {};
  for (const pot of pots) {
    const text = input.sameForAll ? shown[0].text : pot.text;
    payload[pot.roundItemId] = [...(payload[pot.roundItemId] ?? []), cleanText(text)];
  }
  return payload;
}

/** 결제 버튼 위에 보일, 택 문구에서 채우거나 고칠 점. 같은 말은 한 줄로 묶고 어느 화분인지 앞에 적는다. */
export function tagTextBlockers(shown: readonly TagPot[]): string[] {
  const labels = new Map<string, string[]>();
  for (const { label, text } of shown) {
    for (const line of TAG_LINES) {
      const problem = tagLineProblem(line, text[line]);
      if (!problem) continue;
      const message = tagLineProblemMessage(line, problem);
      labels.set(message, [...(labels.get(message) ?? []), label]);
    }
  }
  return [...labels].map(([message, [first, ...others]]) => {
    if (shown.length === 1) return message;
    return `${first}${others.length > 0 ? ` 외 ${others.length}개` : ''}: ${message}`;
  });
}

/** 글자 수 표시와 고칠 점. 글자 수는 서버와 같이 정리한 글로 센다. */
export function tagLineState(line: TagLine, value: string) {
  return {
    length: Array.from(normalizeTagLine(value)).length,
    maxLength: TAG_LINE_MAX_LENGTHS[line],
    problem: tagLineProblem(line, value),
  };
}
