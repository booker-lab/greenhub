import {
  PRODUCT_PHOTO_KINDS,
  type Product,
  type ProductPreviewData,
  type ProductSize,
  resolvePhotoByKind,
  type StemType,
  type Variety,
} from '@greenhub/shared';
import type { DetailFillProduct } from './detailFill';
import { photoByKindBody } from './photoKind';
import type { ProductPhotos } from './photoSlots';
import { pickCriteriaBody, pickCriteriaFromProduct } from './pickCriteria';
import { optionalInt } from './productExtras';
import { type SelectionForm, selectionFromProduct } from './TouchSelector';

// 상세페이지 화면이 다루는 칸. 여기 없는 칸(이름·가격·색상 등)은 이 화면이 보내지 않는다.

/** 이 화면에서 적는 크기 칸. 폭은 다루지 않으므로 저장할 때 저장된 값을 남긴다. */
export const DETAIL_SIZE_FIELDS = [
  { key: 'heightCm', label: '키', unit: 'cm', max: 500 },
  { key: 'potDiameterCm', label: '화분 지름', unit: 'cm', max: 200 },
  { key: 'bloomCount', label: '꽃 송이', unit: '개', max: 500 },
] as const satisfies ReadonlyArray<{
  key: keyof ProductSize;
  label: string;
  unit: string;
  max: number;
}>;
type SizeKey = (typeof DETAIL_SIZE_FIELDS)[number]['key'];

export interface DetailPageForm extends ProductPhotos {
  size: Record<SizeKey, string>;
  /** 예전 상품처럼 저장된 값이 없으면 빈 문자열이다(손님 화면에도 꽃대가 보이지 않는다). */
  stemType: StemType | '';
  pickCriteria: string[];
  /** 고른 품종. 이 화면에서는 비어 있을 때 파일 불러오기만 채운다. */
  varietyId: string;
}

const sizeText = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : '';

export function detailFormFromProduct(product: Partial<Product>): DetailPageForm {
  const images = product.images ?? [];
  return {
    images,
    photoByKind: resolvePhotoByKind(images, product.photoByKind),
    size: {
      heightCm: sizeText(product.size?.heightCm),
      potDiameterCm: sizeText(product.size?.potDiameterCm),
      bloomCount: sizeText(product.size?.bloomCount),
    },
    stemType: product.selection?.stemType ?? '',
    pickCriteria: pickCriteriaFromProduct(product),
    varietyId: product.varietyId ?? '',
  };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

function detailChanges(form: DetailPageForm, saved: DetailPageForm) {
  return {
    photos:
      !sameList(form.images, saved.images) ||
      PRODUCT_PHOTO_KINDS.some((kind) => form.photoByKind[kind] !== saved.photoByKind[kind]),
    size: DETAIL_SIZE_FIELDS.filter(({ key }) => form.size[key] !== saved.size[key]),
    stemType: form.stemType !== saved.stemType,
    pickCriteria: !sameList(form.pickCriteria, saved.pickCriteria),
    varietyId: form.varietyId !== saved.varietyId,
  };
}

export function isDetailFormDirty(form: DetailPageForm, saved: DetailPageForm): boolean {
  const changes = detailChanges(form, saved);
  return (
    changes.photos ||
    changes.size.length > 0 ||
    changes.stemType ||
    changes.pickCriteria ||
    changes.varietyId
  );
}

export type DetailBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * 바꾼 칸만 담은 저장 본문. 서버가 통째로 바꾸는 size·selection은 저장 직전에 다시 읽은 상품(latest)의
 * 나머지 값에 합쳐, 그사이 상품 수정 화면에서 바꾼 색상이나 이 화면에 없는 폭을 되돌리지 않는다.
 */
export function detailPageBody(
  form: DetailPageForm,
  saved: DetailPageForm,
  latest: Partial<Product>,
): DetailBodyResult {
  const changes = detailChanges(form, saved);
  const body: Record<string, unknown> = {};
  if (changes.photos) {
    body.images = form.images;
    Object.assign(body, photoByKindBody(form.images, form.photoByKind, latest.photoByKind != null));
  }
  if (changes.size.length > 0) {
    const size: ProductSize = { ...latest.size };
    try {
      for (const { key, label, max } of changes.size) {
        const value = optionalInt(form.size[key], label, 1, max);
        if (value === undefined) delete size[key];
        else size[key] = value;
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : '크기를 확인해 주세요.' };
    }
    body.size = size;
  }
  if (changes.stemType && form.stemType) {
    body.selection = mergeStemType(latest, form.stemType);
  }
  if (changes.pickCriteria) {
    const pickCriteria = pickCriteriaBody(form.pickCriteria);
    if (!pickCriteria.ok) return pickCriteria;
    body.pickCriteria = pickCriteria.criteria;
  }
  if (changes.varietyId && form.varietyId) body.varietyId = form.varietyId;
  return { ok: true, body };
}

/** 저장된 선택 값에 꽃대만 바꿔 넣는다. 저장된 적 없는 관리 난이도는 지어내지 않는다. */
function mergeStemType(latest: Partial<Product>, stemType: StemType): Partial<SelectionForm> {
  const { careLevel, ...rest } = selectionFromProduct(latest);
  return { ...rest, ...(latest.selection?.careLevel ? { careLevel } : {}), stemType };
}

/** 지금 적은 값으로 본 크기. 숫자가 아닌 칸은 뺀다. */
function currentSize(form: DetailPageForm, product: Partial<Product>): ProductSize {
  const size: ProductSize = { ...product.size };
  for (const { key } of DETAIL_SIZE_FIELDS) {
    const value = Number(form.size[key]);
    if (value > 0) size[key] = value;
    else delete size[key];
  }
  return size;
}

/** 저장 전 값으로 센 칸을 위한 상품 모양. */
export function detailFillProduct(
  form: DetailPageForm,
  product: Partial<Product>,
): DetailFillProduct {
  return {
    images: form.images,
    photoByKind: form.photoByKind,
    size: currentSize(form, product),
    pickCriteria: form.pickCriteria,
    varietyId: form.varietyId,
  };
}

/** 손님 화면 미리보기에 보낼 값. 이 화면이 다루지 않는 칸은 저장된 값을 그대로 쓴다. */
export function detailPreviewData(
  form: DetailPageForm,
  product: Partial<Product>,
  variety: Variety | null | undefined,
  storeName: string | null,
): ProductPreviewData {
  return {
    product: {
      name: product.name ?? '',
      price: product.price ?? 0,
      images: form.images,
      photoByKind: form.photoByKind,
      size: currentSize(form, product),
      pickCriteria: form.pickCriteria,
      selection: form.stemType
        ? (mergeStemType(product, form.stemType) as Product['selection'])
        : product.selection,
      careGuide: product.careGuide,
      notice: product.notice,
    },
    variety: variety
      ? {
          name: variety.name,
          intro: variety.intro,
          careGuide: variety.careGuide,
          occasions: variety.occasions,
          bloomDuration: variety.bloomDuration,
          careLevel: variety.careLevel,
        }
      : null,
    roundNote: null,
    storeName,
  };
}
