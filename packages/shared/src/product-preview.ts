import type { Product } from './product.types.js'
import { resolvePhotoByKind } from './benchmark.types.js'
import type { Variety } from './variety.types.js'

// 판매자 앱이 채우는 중인 상품을 손님 앱의 실제 상세 화면으로 바로 보여 주는 미리보기의 약속
// (docs/specs/frontend/product-registration-restructure-plan.md §6 Q96).
// 판매자 앱이 손님 앱의 PRODUCT_PREVIEW_PATH를 iframe으로 열고 postMessage로 값을 보낸다. 저장하지 않은 값이라
// 주소나 서버를 거치지 않는다. 손님 앱은 판매자 앱 출처에서 온 메시지만 받고, 받은 값은 아래 parse로만 읽는다.

export const CONSUMER_APP_ORIGIN = 'https://greenlove.co.kr'
export const SELLER_APP_ORIGIN = 'https://seller.greenlove.co.kr'

/** 손님 앱의 미리보기 화면 경로. */
export const PRODUCT_PREVIEW_PATH = '/preview/product'

/** 손님 앱 → 판매자 앱: 값을 받을 준비가 됐다. 판매자 앱은 이것을 받을 때마다 지금 값을 보낸다. */
export const PRODUCT_PREVIEW_READY = 'greenhub:product-preview-ready'
/** 판매자 앱 → 손님 앱: 지금 채운 값. 바뀔 때마다 전체를 다시 보낸다. */
export const PRODUCT_PREVIEW_UPDATE = 'greenhub:product-preview-update'

type PreviewProduct = Pick<Product, 'name' | 'price' | 'images'> &
  Partial<Pick<Product, 'category' | 'selection' | 'size' | 'pickCriteria' | 'photoByKind' | 'careGuide' | 'notice'>>
type PreviewVariety = Partial<
  Pick<Variety, 'name' | 'intro' | 'careGuide' | 'occasions' | 'bloomDuration' | 'careLevel'>
>

export interface ProductPreviewData {
  /** 아직 가격을 적지 않았으면 price는 0이다. */
  product: PreviewProduct
  variety: PreviewVariety | null
  /** 이번 회차 한마디. 상품 화면에는 회차가 없으므로 보통 null이다. */
  roundNote: string | null
  storeName: string | null
}

export interface ProductPreviewUpdateMessage {
  type: typeof PRODUCT_PREVIEW_UPDATE
  data: ProductPreviewData
}

export interface ProductPreviewReadyMessage {
  type: typeof PRODUCT_PREVIEW_READY
}

type Fields = Record<string, unknown>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => text(item) !== null) : []
}

/** 글자 칸만 남긴다. 남는 것이 없으면 undefined다. */
function textFields(value: unknown, keys: readonly string[]): Record<string, string> | undefined {
  if (!isFields(value)) return undefined
  const entries = keys.flatMap((key) => {
    const item = text(value[key])
    return item === null ? [] : [[key, item] as const]
  })
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function positiveFields(value: unknown, keys: readonly string[]): Record<string, number> | undefined {
  if (!isFields(value)) return undefined
  const entries = keys.flatMap((key) => {
    const item = value[key]
    return typeof item === 'number' && Number.isFinite(item) && item > 0 ? [[key, item] as const] : []
  })
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function isWebAddress(value: string): boolean {
  return /^https?:\/\//.test(value)
}

/**
 * 받은 메시지에서 화면이 쓰는 칸만 골라 읽는다. 우리 메시지가 아니거나 상품이 없으면 null이다.
 * 모르는 칸과 모양이 다른 값은 버린다. 정해진 목록(stemType 등) 밖의 글자는 화면의 이름표 표가 걸러 낸다.
 */
export function parseProductPreviewUpdate(message: unknown): ProductPreviewData | null {
  if (!isFields(message) || message.type !== PRODUCT_PREVIEW_UPDATE) return null
  if (!isFields(message.data) || !isFields(message.data.product)) return null
  const { product, variety, roundNote, storeName } = message.data
  const images = texts(product.images).filter(isWebAddress)
  const price = product.price
  return {
    product: {
      name: text(product.name) ?? '',
      price: typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : 0,
      images,
      // 원산지를 비웠을 때 보일 값을 정한다(defaultNoticeOrigin). 모르는 분류면 화면이 그 줄을 뺀다.
      category: (text(product.category) ?? undefined) as Product['category'] | undefined,
      photoByKind: resolvePhotoByKind(images, product.photoByKind),
      pickCriteria: texts(product.pickCriteria),
      size: positiveFields(product.size, ['heightCm', 'widthCm', 'potDiameterCm', 'bloomCount']),
      selection: textFields(product.selection, [
        'stemType',
        'fragrance',
        'bloomCondition',
        'careLevel',
      ]) as unknown as Product['selection'],
      careGuide: textFields(product.careGuide, [
        'watering',
        'light',
        'temperature',
        'repotting',
      ]) as unknown as Product['careGuide'],
      notice: textFields(product.notice, [
        'itemName',
        'origin',
        'producer',
        'certification',
        'csPhone',
      ]),
    },
    variety: isFields(variety)
      ? {
          ...textFields(variety, ['name', 'intro', 'bloomDuration', 'careLevel']),
          careGuide: textFields(variety.careGuide, ['watering', 'light', 'temperature']),
          occasions: texts(variety.occasions) as Variety['occasions'],
        }
      : null,
    roundNote: text(roundNote),
    storeName: text(storeName),
  }
}
