'use client';

import type { Variety } from '@greenhub/shared';
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from 'react';
import {
  type DetailPackageFileResult,
  DETAIL_PACKAGE_RETRY,
  detailPackageTitle,
  readDetailPackageFile,
  unknownFieldsMessage,
} from '../../../lib/detail-package-file';
import { mergeImportUndo } from '../../../lib/import-undo';
import {
  createVarietyDogamForm,
  varietiesNamed,
  type VarietyDogamForm,
  varietyDogamNow,
  varietyDogamPatch,
  varietyDogamPatchLabels,
  type VarietyDogamUndo,
  withVarietyDogamPatch,
} from './_lib';

export interface VarietyPackageDone {
  title: string;
  filled: string[];
  /** 약속에 없어 넣지 않은 칸의 안내 */
  note: string | null;
}

const STOPPED_MESSAGE = '다른 것을 고르는 동안 불러오기를 멈췄어요. 파일을 다시 골라 주세요.';

/**
 * 상세페이지 파일로 도감 칸을 채운다. 파일의 품종 이름으로 품종을 스스로 고르고, 사진은 쓰지 않는다.
 * 쓰던 글을 두고 다른 품종으로 옮겨 가야 하면 나가기 확인을 거친다. 이미 고른 품종이면 되돌리기가 쓰던 글을
 * 되살리므로 묻지 않는다. 저장은 사람이 누른다.
 *
 * 파일을 고른 때부터 다 채울 때까지가 한 작업이다. 저장·다른 품종·화면 떠나기·새 파일이 앞 작업을 무효로
 * 만들고, 무효가 된 작업은 늦게 끝나도 아무것도 바꾸지 않는다.
 */
export function useVarietyPackageImport({
  varieties,
  selectedId,
  form,
  busy,
  asking,
  leave,
  openVariety,
  setForm,
  undo,
  setUndo,
}: {
  /** 마지막으로 저장된 값의 품종 목록 */
  varieties: readonly Variety[];
  /** 지금 고른 품종과 그 편집 칸의 글 */
  selectedId: string | null;
  form: VarietyDogamForm | null;
  /** 저장하는 중인지. 이 동안에는 불러오지 않는다. */
  busy: boolean;
  /** 나가기 확인 창이 떠 있는지. 이때 leave를 부르면 창이 할 일이 바뀐다. */
  asking: boolean;
  /** 쓰던 글이 있으면 먼저 묻는다. */
  leave: (action: () => void) => void;
  /** 품종을 고르고 저장된 값으로 칸을 채운다. */
  openVariety: (variety: Variety) => void;
  setForm: Dispatch<SetStateAction<VarietyDogamForm | null>>;
  /** 되돌릴 값. 나가기 확인이 먼저 봐야 해서 화면이 갖는다. */
  undo: VarietyDogamUndo | null;
  setUndo: (undo: VarietyDogamUndo | null) => void;
}) {
  const [reading, setReadingState] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<VarietyPackageDone | null>(null);
  const [undone, setUndone] = useState(false);
  // 파일을 읽는 사이 저장하거나 글을 고칠 수 있어, 채울 때는 그 순간의 값을 본다.
  const latest = useRef({ varieties, selectedId, form, busy, asking, leave, openVariety, undo });
  latest.current = { varieties, selectedId, form, busy, asking, leave, openVariety, undo };
  /** 지금 작업의 번호. 바뀌면 앞 작업은 무효다. */
  const runRef = useRef(0);
  const readingRef = useRef(false);

  function setReading(next: boolean) {
    readingRef.current = next;
    setReadingState(next);
  }

  function cancel() {
    runRef.current += 1;
    setReading(false);
  }

  // 화면을 떠나면 읽던 파일을 버린다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 떠날 때 한 번만 정리한다
  useEffect(() => cancel, []);

  async function pick(file: File) {
    if (latest.current.busy) return;
    cancel();
    const run = runRef.current;
    setFailure(null);
    setReading(true);
    await guarded(run, async () => {
      const result = await readDetailPackageFile(file);
      if (run === runRef.current) place(run, result);
    });
  }

  /** 예기치 못한 일로 멈춰도 안내로 끝내고 단추와 저장을 푼다. */
  async function guarded(run: number, work: () => void | Promise<void>) {
    try {
      await work();
    } catch {
      if (run !== runRef.current) return;
      cancel();
      setFailure(DETAIL_PACKAGE_RETRY);
    }
  }

  function place(run: number, result: DetailPackageFileResult) {
    setReading(false);
    if (latest.current.asking) {
      cancel();
      setFailure(STOPPED_MESSAGE);
      return;
    }
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    const { value } = result;
    const { name } = value.variety;
    if (!name) {
      setFailure('파일에 품종 이름이 없어요.');
      return;
    }
    const patch = varietyDogamPatch(value.variety);
    if (Object.keys(patch).length === 0) {
      setFailure('파일에 품종 도감에 넣을 글이 없어요.');
      return;
    }
    const found = varietiesNamed(latest.current.varieties, name);
    if (found.length !== 1) {
      setFailure(
        found.length === 0
          ? `품종 목록에 '${name}' 품종이 없어요.`
          : `품종 목록에 '${name}' 품종이 둘 이상이라 고르지 못했어요.`,
      );
      return;
    }
    const { id } = found[0];
    const fill = () => {
      // 한 번만 채운다. 확인 창이 늦게 불러도 무효가 된 불러오기는 아무것도 하지 않는다.
      if (run !== runRef.current) return;
      const now = latest.current;
      const variety = now.varieties.find((item) => item.id === id) ?? found[0];
      // 이미 고른 품종이면 지금 글 위에, 아니면 그 품종의 저장된 글 위에 파일에 있는 칸만 얹는다.
      const isOpen = now.selectedId === id && now.form !== null;
      const base = isOpen && now.form ? now.form : createVarietyDogamForm(variety);
      const nextUndo = mergeImportUndo(isOpen ? now.undo : null, varietyDogamNow(base, patch), patch);
      const nextDone = {
        title: detailPackageTitle(value),
        filled: varietyDogamPatchLabels(patch),
        note: unknownFieldsMessage(value.unknownFields),
      };
      cancel();
      if (!isOpen) now.openVariety(variety);
      setForm((current) => current && withVarietyDogamPatch(current, patch));
      setUndo(nextUndo);
      setUndone(false);
      setDone(nextDone);
    };
    if (latest.current.selectedId === id) fill();
    else latest.current.leave(() => void guarded(run, fill));
  }

  return {
    reading,
    failure,
    done,
    undone,
    pick,
    undo: () => {
      const now = latest.current;
      if (now.busy || !now.undo) return;
      const { before } = now.undo;
      setForm((current) => current && withVarietyDogamPatch(current, before));
      setUndo(null);
      setDone(null);
      setUndone(true);
    },
    /** 진행 중인 불러오기를 그만둔다. 이미 채운 것과 되돌리기는 그대로다. */
    cancel,
    /** 다른 품종을 누르면 읽던 파일을 버리고 알린다. 읽는 중이 아니었으면 null이다. */
    stop: (): string | null => {
      const message = readingRef.current ? STOPPED_MESSAGE : null;
      cancel();
      if (message) setFailure(message);
      return message;
    },
    /** 저장을 마치거나 다른 품종을 고르면 되돌릴 것이 없다. 남길 안내가 있으면 넘긴다. */
    clear: (message: string | null = null) => {
      cancel();
      setUndo(null);
      setFailure(message);
      setDone(null);
      setUndone(false);
    },
  };
}
