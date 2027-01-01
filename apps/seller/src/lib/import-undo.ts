/** 불러오기가 덮은 값. 저장하기 전에 이어서 불러온 것을 모두 합친다. */
export interface ImportUndo<Values extends object> {
  /** 되돌릴 값 */
  before: Partial<Values>;
  /** 마지막으로 불러온 값. 그 뒤 사람이 고쳤는지 가린다. */
  filled: Partial<Values>;
}

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 이번 불러오기까지 합친 되돌리기를 만든다. 칸마다 맨 처음 불러오기 앞의 값을 지킨다.
 * 다만 앞 불러오기가 채운 뒤 사람이 고친 칸은, 이번에 덮이면 사라질 그 글을 되돌릴 값으로 삼는다.
 * together는 함께 움직여야 하는 칸들이다(사진과 사진 종류).
 */
export function mergeImportUndo<Values extends object>(
  previous: ImportUndo<Values> | null,
  now: Partial<Values>,
  values: Partial<Values>,
  together: readonly (keyof Values)[] = [],
): ImportUndo<Values> {
  const before: Partial<Values> = { ...previous?.before };
  for (const key of Object.keys(values) as (keyof Values)[]) {
    const group = together.includes(key) ? together : [key];
    const untouched =
      previous !== null &&
      group.every((item) => item in previous.filled && isSame(now[item], previous.filled[item]));
    if (!untouched) before[key] = now[key];
  }
  return { before, filled: { ...previous?.filled, ...values } };
}

/** 되돌리기로만 살릴 수 있는 쓰던 글이 있는지. stored는 같은 칸들의 저장된 값이다. */
export function holdsUnsavedText<Values extends object>(
  undo: ImportUndo<Values> | null,
  stored: (before: Partial<Values>) => Partial<Values>,
): boolean {
  return undo !== null && !isSame(undo.before, stored(undo.before));
}
