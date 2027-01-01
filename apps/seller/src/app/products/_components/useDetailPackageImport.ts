'use client';

import type { DetailPackage } from '@greenhub/shared';
import { type Dispatch, type SetStateAction, useRef, useState } from 'react';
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
  matchVariety,
  photoFile,
  valuesBefore,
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

/**
 * 상세페이지 파일 불러오기. 파일을 검사하고 사진을 모두 올린 뒤에 폼을 한꺼번에 채운다.
 * 그 앞에서 멈추면 폼의 값은 하나도 바뀌지 않는다. 저장은 사람이 누른다.
 */
export function useDetailPackageImport({
  mode,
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
  const [step, setStep] = useState<'reading' | 'uploading' | null>(null);
  const [asking, setAsking] = useState<{ value: DetailPackage; name: string } | null>(null);
  const [failure, setFailure] = useState<DetailPackageFailure | null>(null);
  const [done, setDone] = useState<DetailPackageDone | null>(null);
  const [undone, setUndone] = useState(false);
  const undoRef = useRef<(() => void) | null>(null);
  // 올리는 동안 고친 값 위에 채우고, 그 값으로 되돌릴 수 있게 지금 폼을 본다.
  const latest = useRef({ form, availableStemTypes });
  latest.current = { form, availableStemTypes };
  // 올리는 동안 폼을 초기화하면 늦게 끝난 불러오기로 다시 채우지 않는다.
  const runRef = useRef(0);

  async function findVariety(value: DetailPackage) {
    const { name } = value.variety;
    if (!name || latest.current.form.varietyId) return { variety: null, failed: false };
    try {
      const varieties = await apiJson<ImportVariety[]>('/varieties', token);
      const category = isNew ? null : latest.current.form.category;
      return { variety: matchVariety(varieties, name, category), failed: false };
    } catch {
      return { variety: null, failed: true };
    }
  }

  async function fill(value: DetailPackage) {
    const run = ++runRef.current;
    setStep('uploading');
    setPhotosUploading(true);
    try {
      const [photos, { variety, failed }] = await Promise.all([
        uploadImageBatch(
          value.photos.map(photoFile),
          PRODUCT_IMAGE_MAX,
          createProductPhotoUpload(storeId),
        ),
        findVariety(value),
      ]);
      if (run !== runRef.current) return;
      if (photos.failures.length > 0) {
        setFailure({
          message: `사진 ${photos.failures.length}장을 올리지 못했어요.`,
          details: photos.failures.map(
            ({ position, name, reason }) => `${position}번째 사진(${name}): ${reason}`,
          ),
        });
        return;
      }

      const before = latest.current;
      const sizeShown = isFeatureOn('size-info');
      const values = importedValues({
        form: before.form,
        value,
        urls: photos.urls,
        isNew,
        variety,
        sizeShown,
      });
      const old = valuesBefore(before.form, values);
      setForm((current) => withImported(current, values));

      // 품종이 정한 출하 형태만 보이므로, 고른 값이 그 밖이면 모두 보이게 해 숨은 값으로 저장되지 않게 한다.
      const stemType = values.stemType ?? before.form.selection.stemType;
      const shown = values.varietyId ? variety?.availableStemTypes : before.availableStemTypes;
      setAvailableStemTypes(shown?.includes(stemType) ? shown : undefined);

      undoRef.current = () => {
        setForm((current) => withImported(current, old));
        setAvailableStemTypes(before.availableStemTypes);
      };
      const notes: string[] = [];
      if (!sizeShown && Object.keys(value.product.size ?? {}).length > 0) {
        notes.push('크기는 지금 화면에 칸이 없어서 넣지 않았어요.');
      }
      if (failed) notes.push('품종 목록을 불러오지 못해서 품종은 고르지 않았어요.');
      const unknown = unknownFieldsMessage(value.unknownFields);
      if (unknown) notes.push(unknown);
      const { intro, careGuide, occasions } = value.variety;
      setDone({
        title: detailPackageTitle(value),
        filled: filledLabels(values),
        notes,
        roundNote: value.roundNote,
        hasVarietyText: Boolean(intro || occasions || Object.keys(careGuide ?? {}).length > 0),
      });
    } catch {
      setFailure({ message: '잠시 뒤 다시 시도해 주세요.', details: [] });
    } finally {
      setStep(null);
      setPhotosUploading(false);
    }
  }

  async function pick(file: File) {
    if (busy || step) return;
    setFailure(null);
    setUndone(false);
    // 읽는 동안 저장하면 저장한 뒤에 칸이 바뀌므로 이때부터 저장을 막는다.
    setStep('reading');
    setPhotosUploading(true);
    const result = await readDetailPackageFile(file);
    setStep(null);
    setPhotosUploading(false);
    if (!result.ok) {
      setFailure({ message: result.message, details: [] });
      return;
    }
    const name = differentFlowerName(latest.current.form.name, result.value);
    if (name) setAsking({ value: result.value, name });
    else await fill(result.value);
  }

  return {
    step,
    busy: busy || step !== null,
    failure,
    done,
    undone,
    pick,
    /** 상품명이 파일의 꽃 이름과 달라 먼저 묻는 중이면 두 이름 */
    asking: asking && { productName: form.name.trim(), fileName: asking.name },
    confirm: () => {
      if (!asking) return;
      setAsking(null);
      void fill(asking.value);
    },
    cancel: () => setAsking(null),
    undo: () => {
      if (busy || step) return;
      undoRef.current?.();
      undoRef.current = null;
      setDone(null);
      setUndone(true);
    },
    /** 저장하거나 폼을 초기화하면 되돌릴 것이 없다. */
    clear: () => {
      runRef.current += 1;
      undoRef.current = null;
      setAsking(null);
      setFailure(null);
      setDone(null);
      setUndone(false);
    },
  };
}

export type DetailPackageImport = ReturnType<typeof useDetailPackageImport>;
