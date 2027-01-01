'use client';

import type { DetailPackage } from '@greenhub/shared';
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from 'react';
import { apiJson } from '@/lib/api';
import { isFeatureOn } from '@/lib/features';
import {
  detailPackageTitle,
  readDetailPackageFile,
  unknownFieldsMessage,
} from '../../../lib/detail-package-file';
import {
  differentFlowerName,
  filledLabels,
  type ImportVariety,
  importedValues,
  matchingVarieties,
  photoFile,
  valuesBefore,
  varietyNotPickedMessage,
  withImported,
} from './detailPackageImport';
import { PRODUCT_IMAGE_MAX, uploadImageBatch } from './image-batch';
import type { ProductFormData } from './productForm.types';
import { createProductPhotoUpload } from './product-photo-upload';

export interface DetailPackageDone {
  title: string;
  filled: string[];
  /** 넣지 않은 것과 그 이유 */
  notes: string[];
  roundNote?: string;
  /** 품종 도감에 넣을 글이 있는지 */
  hasVarietyText: boolean;
}

export interface DetailPackageFailure {
  message: string;
  details: string[];
}

interface Options {
  mode: 'create' | 'edit';
  productId: string | undefined;
  storeId: string;
  token: string;
  form: ProductFormData;
  setForm: Dispatch<SetStateAction<ProductFormData>>;
  availableStemTypes: string[] | undefined;
  setAvailableStemTypes: (stemTypes: string[] | undefined) => void;
  /** 저장하거나 사진을 올리는 중인지. 이 동안에는 불러오거나 되돌리지 않는다. */
  busy: boolean;
  setPhotosUploading: (uploading: boolean) => void;
}

/** 파일 하나를 불러오는 일. 사진은 한 번만 올리고, 이름을 다시 물은 뒤에도 이어서 쓴다. */
interface ImportJob {
  value: DetailPackage;
  /** 올린 사진의 주소. 올리기 전에는 없다. */
  urls?: string[];
  /** 품종 목록. 불러오지 못했으면 null이다. */
  varieties?: ImportVariety[] | null;
  /** 파일과 달라도 불러오기로 한 상품명 */
  confirmedName?: string;
}

/** 고른 출하 형태가 선택지에 없으면 모두 보이게 해, 숨은 값이 저장되지 않게 한다. */
function shownStemTypes(stemTypes: string[] | undefined, stemType: string): string[] | undefined {
  return stemTypes?.includes(stemType) ? stemTypes : undefined;
}

/**
 * 상세페이지 파일 불러오기. 파일을 검사하고 사진을 모두 올린 뒤에 폼을 한꺼번에 채운다.
 * 그 앞에서 멈추면 폼의 값은 하나도 바뀌지 않는다. 저장은 사람이 누른다.
 *
 * 파일을 고른 때부터 다 채울 때까지가 한 작업이다. 초기화·저장·다른 상품·화면 떠나기·새 파일이 앞 작업을
 * 무효로 만들고, 무효가 된 작업은 늦게 끝나도 아무것도 바꾸지 않는다.
 */
export function useDetailPackageImport({
  mode,
  productId,
  storeId,
  token,
  form,
  setForm,
  availableStemTypes,
  setAvailableStemTypes,
  busy,
  setPhotosUploading,
}: Options) {
  const isNew = mode === 'create';
  const [step, setStepState] = useState<'reading' | 'uploading' | null>(null);
  const [asking, setAsking] = useState<{
    /** 창을 만들 때의 작업 번호. 그 뒤 무효가 됐으면 창의 버튼은 아무것도 하지 않는다. */
    run: number;
    job: ImportJob;
    productName: string;
    fileName: string;
  } | null>(null);
  const [failure, setFailure] = useState<DetailPackageFailure | null>(null);
  const [done, setDone] = useState<DetailPackageDone | null>(null);
  const [undone, setUndone] = useState(false);
  const undoRef = useRef<(() => void) | null>(null);
  // 채우거나 되돌릴 때는 시작할 때의 값이 아니라 그 순간의 폼을 본다.
  const latest = useRef({ form, availableStemTypes, busy });
  latest.current = { form, availableStemTypes, busy };
  /** 지금 작업의 번호. 바뀌면 앞 작업은 무효다. */
  const runRef = useRef(0);
  /** 지금 작업이 읽거나 올리는 중인지. 사진 칸이 올리는 중인 것과 가린다. */
  const workingRef = useRef(false);

  // 읽는 동안 저장하면 저장한 뒤에 칸이 바뀌므로 읽을 때부터 저장을 막는다.
  function setStep(next: 'reading' | 'uploading' | null) {
    if (next || workingRef.current) setPhotosUploading(next !== null);
    workingRef.current = next !== null;
    setStepState(next);
  }

  function invalidate() {
    runRef.current += 1;
    setStep(null);
    setAsking(null);
  }

  function clear() {
    invalidate();
    undoRef.current = null;
    setFailure(null);
    setDone(null);
    setUndone(false);
  }

  // 다른 상품으로 바뀌거나 화면을 떠나면 앞 상품의 작업과 되돌리기를 버린다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 대상이 바뀔 때만 정리한다
  useEffect(() => clear, [mode, productId, storeId]);

  async function loadVarieties(value: DetailPackage): Promise<ImportVariety[] | null> {
    if (!value.variety.name) return [];
    try {
      const varieties = await apiJson<ImportVariety[]>('/varieties', token);
      return Array.isArray(varieties) ? varieties : null;
    } catch {
      return null;
    }
  }

  /** 이름 확인 → 사진 올리기 → 이름 다시 확인 → 채우기. 물어야 하면 멈추고, 답하면 여기서 잇는다. */
  async function proceed(run: number, job: ImportJob) {
    const productName = latest.current.form.name.trim();
    const fileName = differentFlowerName(productName, job.value);
    if (fileName && productName !== job.confirmedName) {
      setStep(null);
      setAsking({ run, job, productName, fileName });
      return;
    }
    if (job.urls) {
      setStep(null);
      fill(job.value, job.urls, job.varieties ?? null);
      return;
    }

    setStep('uploading');
    try {
      const [photos, varieties] = await Promise.all([
        uploadImageBatch(
          job.value.photos.map(photoFile),
          PRODUCT_IMAGE_MAX,
          createProductPhotoUpload(storeId),
        ),
        loadVarieties(job.value),
      ]);
      if (run !== runRef.current) return;
      if (photos.failures.length > 0) {
        setStep(null);
        setFailure({
          message: `사진 ${photos.failures.length}장을 올리지 못했어요.`,
          details: photos.failures.map(
            ({ position, name, reason }) => `${position}번째 사진(${name}): ${reason}`,
          ),
        });
        return;
      }
      await proceed(run, { ...job, urls: photos.urls, varieties });
    } catch {
      if (run !== runRef.current) return;
      setStep(null);
      setFailure({ message: '잠시 뒤 다시 시도해 주세요.', details: [] });
    }
  }

  function fill(value: DetailPackage, urls: string[], varieties: ImportVariety[] | null) {
    const before = latest.current;
    const notes: string[] = [];
    const sizeShown = isFeatureOn('size-info');
    if (!sizeShown && Object.keys(value.product.size ?? {}).length > 0) {
      notes.push('크기는 지금 화면에 칸이 없어서 넣지 않았어요.');
    }
    let variety: ImportVariety | null = null;
    const { name, intro, careGuide, occasions } = value.variety;
    if (name && !before.form.varietyId) {
      if (varieties) {
        const category = isNew ? null : before.form.category;
        const matches = matchingVarieties(varieties, name, category);
        if (matches.length === 1) variety = matches[0];
        else notes.push(varietyNotPickedMessage(name, matches.length, category));
      } else {
        notes.push('품종 목록을 불러오지 못해서 품종은 고르지 않았어요.');
      }
    }
    const unknown = unknownFieldsMessage(value.unknownFields);
    if (unknown) notes.push(unknown);

    const values = importedValues({ form: before.form, value, urls, isNew, variety, sizeShown });
    const old = valuesBefore(before.form, values);
    setForm((current) => withImported(current, values));
    setAvailableStemTypes(
      shownStemTypes(
        variety ? variety.availableStemTypes : before.availableStemTypes,
        values.stemType ?? before.form.selection.stemType,
      ),
    );

    undoRef.current = () => {
      const now = latest.current;
      setForm((current) => withImported(current, old));
      // 불러오기가 품종을 바꾸지 않았으면 지금 품종의 선택지를 그대로 쓴다.
      setAvailableStemTypes(
        shownStemTypes(
          variety ? before.availableStemTypes : now.availableStemTypes,
          old.stemType ?? now.form.selection.stemType,
        ),
      );
    };
    setDone({
      title: detailPackageTitle(value),
      filled: filledLabels(values),
      notes,
      roundNote: value.roundNote,
      hasVarietyText: Boolean(intro || occasions || Object.keys(careGuide ?? {}).length > 0),
    });
  }

  async function pick(file: File) {
    // 저장 중이거나 사진 칸이 올리는 중이면 받지 않는다. 앞 파일을 읽거나 올리는 중이면 새 파일로 바꾼다.
    if (latest.current.busy && !workingRef.current) return;
    invalidate();
    const run = runRef.current;
    setFailure(null);
    setUndone(false);
    setStep('reading');
    const result = await readDetailPackageFile(file);
    if (run !== runRef.current) return;
    if (!result.ok) {
      setStep(null);
      setFailure({ message: result.message, details: [] });
      return;
    }
    await proceed(run, { value: result.value });
  }

  return {
    step,
    busy: busy || step !== null,
    failure,
    done,
    undone,
    pick,
    /** 상품명이 파일의 꽃 이름과 달라 먼저 묻는 중이면 두 이름 */
    asking: asking && { productName: asking.productName, fileName: asking.fileName },
    confirm: () => {
      if (asking?.run !== runRef.current) return;
      // 번호를 새로 받아 같은 창의 버튼이 두 번 눌려도 한 번만 잇는다.
      invalidate();
      void proceed(runRef.current, { ...asking.job, confirmedName: asking.productName });
    },
    cancel: () => {
      if (asking?.run === runRef.current) invalidate();
    },
    /** 진행 중인 불러오기를 그만둔다. 이미 채운 것과 되돌리기는 그대로다. */
    stop: invalidate,
    undo: () => {
      if (latest.current.busy) return;
      undoRef.current?.();
      undoRef.current = null;
      setDone(null);
      setUndone(true);
    },
    /** 저장을 마치거나 폼을 새로 채우면 되돌릴 것이 없다. */
    clear,
  };
}

export type DetailPackageImport = ReturnType<typeof useDetailPackageImport>;
