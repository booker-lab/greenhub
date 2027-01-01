import {
  type DetailPackage,
  type DetailPackagePhoto,
  PRODUCT_PHOTO_KIND_LABELS,
  type StemType,
  type Variety,
} from '@greenhub/shared';
import { detailPackageName, isSameFlowerName } from '../../../lib/detail-package-file';
import type { PhotoByKind } from './photoKind';
import type { ProductFormData } from './productForm.types';

// 상세페이지 파일을 상품 폼에 채우는 순수 로직. 순서와 화면 상태는 useDetailPackageImport가 소유한다.

/** 불러오기가 읽고 쓰는 폼의 칸. 상품 등록 폼은 그대로, 상세페이지 채우기 화면은 이 모양으로 바꿔 넘긴다. */
export type ImportForm = Pick<
  ProductFormData,
  'images' | 'photoByKind' | 'name' | 'category' | 'varietyId' | 'pickCriteria'
> & {
  /** 꽃대를 고른 적 없는 예전 상품은 빈 글자다. */
  selection: { colors: string[]; stemType: StemType | '' };
  extras: Pick<ProductFormData['extras'], 'heightCm' | 'potDiameterCm' | 'bloomCount'>;
};

/** 불러오기가 바꾸는 칸. 되돌릴 때도 같은 모양으로 그 앞의 값을 담는다. */
export type ImportedValues = Partial<
  Omit<ImportForm, 'selection' | 'extras'> & ImportForm['selection'] & ImportForm['extras']
>;

export type ImportVariety = Pick<Variety, 'id' | 'name' | 'category' | 'availableStemTypes'>;

const SIZE_KEYS = ['heightCm', 'potDiameterCm', 'bloomCount'] as const;

/** 파일의 사진을 올릴 수 있는 파일로 바꾼다. 이름은 못 올렸을 때 어느 사진인지 알리는 데만 쓴다. */
export function photoFile({ kind, base64 }: DetailPackagePhoto): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new File([bytes], `${PRODUCT_PHOTO_KIND_LABELS[kind]}.jpg`, { type: 'image/jpeg' });
}

/** 이미 쓴 상품명이 파일의 꽃 이름과 다르면 파일의 이름을, 아니면 null을 돌려준다. */
export function differentFlowerName(formName: string, value: DetailPackage): string | null {
  const name = detailPackageName(value);
  return name && formName.trim() && !isSameFlowerName(formName, name) ? name : null;
}

/**
 * 파일의 품종과 이름이 같은 품종들. 하나일 때만 스스로 고른다.
 * 수정 화면은 카테고리를 바꾸지 않으므로 지금 카테고리 안에서만 찾는다.
 */
export function matchingVarieties(
  varieties: readonly ImportVariety[],
  name: string,
  category: string | null,
): ImportVariety[] {
  return varieties.filter(
    (variety) =>
      isSameFlowerName(variety?.name, name) && (category === null || variety.category === category),
  );
}

/** 함께 되돌려야 하는 칸. 사진 종류는 사진의 주소를 가리킨다. */
export const PHOTO_VALUES = ['images', 'photoByKind'] as const;

/** 이름이 같은 품종이 하나가 아니라 고르지 못했다는 안내. */
export function varietyNotPickedMessage(name: string, count: number, category: string | null): string {
  const place = category === null ? '품종 목록에' : '지금 카테고리에';
  return `${place} '${name}' 품종이 ${count === 0 ? '없어서' : '둘 이상이라'} 고르지 못했어요.`;
}

/** 파일에서 폼에 넣을 값. 파일에 없거나 화면에 없는 칸은 결과에도 없다. */
export function importedValues({
  form,
  value,
  urls,
  isNew,
  variety,
  sizeShown,
  colorsShown,
}: {
  form: ImportForm;
  value: DetailPackage;
  /** 파일의 사진 순서대로 올린 주소 */
  urls: string[];
  isNew: boolean;
  variety: ImportVariety | null;
  sizeShown: boolean;
  colorsShown: boolean;
}): ImportedValues {
  const { product } = value;
  const photoByKind: PhotoByKind = {};
  for (const [index, photo] of value.photos.entries()) photoByKind[photo.kind] = urls[index];
  const values: ImportedValues = { images: urls, photoByKind };
  if (isNew && product.name && !form.name.trim()) values.name = product.name;
  if (variety && !form.varietyId) {
    values.varietyId = variety.id;
    if (isNew && variety.category) values.category = variety.category;
  }
  if (colorsShown && product.colors) values.colors = product.colors;
  if (product.stemType) values.stemType = product.stemType;
  if (sizeShown) {
    for (const key of SIZE_KEYS) {
      const size = product.size?.[key];
      if (size !== undefined) values[key] = String(size);
    }
  }
  if (product.pickCriteria) values.pickCriteria = product.pickCriteria;
  return values;
}

/** 폼에 값을 넣는다. 값에 없는 칸은 그대로다. */
export function withImported<Form extends ImportForm>(form: Form, values: ImportedValues): Form {
  const { colors, stemType, heightCm, potDiameterCm, bloomCount, ...top } = values;
  const next = { ...form, ...top, selection: { ...form.selection }, extras: { ...form.extras } };
  if (colors !== undefined) next.selection.colors = colors;
  if (stemType !== undefined) next.selection.stemType = stemType;
  for (const [key, size] of Object.entries({ heightCm, potDiameterCm, bloomCount })) {
    if (size !== undefined) next.extras[key as (typeof SIZE_KEYS)[number]] = size;
  }
  return next;
}

/** 같은 칸들의 이 폼에서의 값. 되돌릴 때 withImported에 그대로 넣는다. */
export function valuesNow(form: ImportForm, values: ImportedValues): ImportedValues {
  const now: Required<ImportedValues> = { ...form, ...form.selection, ...form.extras };
  return Object.fromEntries(
    Object.keys(values).map((key) => [key, now[key as keyof ImportedValues]]),
  );
}

/** 채운 칸의 화면 이름. 화면에 보이는 순서다. */
export function filledLabels(values: ImportedValues): string[] {
  const labels = [`사진 ${values.images?.length ?? 0}장`];
  if (values.name !== undefined) labels.push('상품명');
  if (values.category !== undefined) labels.push('카테고리');
  if (values.varietyId !== undefined) labels.push('품종');
  if (values.stemType !== undefined) labels.push('출하 형태');
  if (values.colors !== undefined) labels.push('색상');
  if (values.pickCriteria !== undefined) labels.push('고르는 기준');
  if (values.heightCm !== undefined) labels.push('높이');
  if (values.potDiameterCm !== undefined) labels.push('화분 지름');
  if (values.bloomCount !== undefined) labels.push('송이 수');
  return labels;
}
