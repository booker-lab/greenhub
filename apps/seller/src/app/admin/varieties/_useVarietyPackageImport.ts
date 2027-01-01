'use client';

import type { Variety } from '@greenhub/shared';
import { type Dispatch, type SetStateAction, useRef, useState } from 'react';
import {
  detailPackageTitle,
  readDetailPackageFile,
  unknownFieldsMessage,
} from '../../../lib/detail-package-file';
import {
  createVarietyDogamForm,
  varietiesNamed,
  varietyDogamBefore,
  type VarietyDogamForm,
  varietyDogamPatch,
  varietyDogamPatchLabels,
  withVarietyDogamPatch,
} from './_lib';

export interface VarietyPackageDone {
  title: string;
  filled: string[];
  /** 약속에 없어 넣지 않은 칸의 안내 */
  note: string | null;
}

/**
 * 상세페이지 파일로 도감 칸을 채운다. 파일의 품종 이름으로 품종을 스스로 고르고, 사진은 쓰지 않는다.
 * 쓰던 글이 있으면 나가기 확인을 거치고, 저장은 사람이 누른다.
 */
export function useVarietyPackageImport({
  varieties,
  leave,
  openVariety,
  setForm,
}: {
  varieties: readonly Variety[];
  /** 쓰던 글이 있으면 먼저 묻는다. */
  leave: (action: () => void) => void;
  /** 품종을 고르고 저장된 값으로 칸을 채운다. */
  openVariety: (variety: Variety) => void;
  setForm: Dispatch<SetStateAction<VarietyDogamForm | null>>;
}) {
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<VarietyPackageDone | null>(null);
  const [undone, setUndone] = useState(false);
  const undoRef = useRef<(() => void) | null>(null);
  // 파일을 읽는 사이 글을 고치면 읽기 전의 확인 함수는 그것을 모른다.
  const latest = useRef({ varieties, leave, openVariety });
  latest.current = { varieties, leave, openVariety };

  async function pick(file: File) {
    setFailure(null);
    setReading(true);
    const result = await readDetailPackageFile(file);
    setReading(false);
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
    const [variety] = found;
    latest.current.leave(() => {
      const before = varietyDogamBefore(createVarietyDogamForm(variety), patch);
      latest.current.openVariety(variety);
      setForm((form) => form && withVarietyDogamPatch(form, patch));
      undoRef.current = () => setForm((form) => form && withVarietyDogamPatch(form, before));
      setUndone(false);
      setDone({
        title: detailPackageTitle(value),
        filled: varietyDogamPatchLabels(patch),
        note: unknownFieldsMessage(value.unknownFields),
      });
    });
  }

  return {
    reading,
    failure,
    done,
    undone,
    pick,
    undo: () => {
      undoRef.current?.();
      undoRef.current = null;
      setDone(null);
      setUndone(true);
    },
    /** 저장하거나 다른 품종을 고르면 되돌릴 것이 없다. */
    clear: () => {
      undoRef.current = null;
      setFailure(null);
      setDone(null);
      setUndone(false);
    },
  };
}
