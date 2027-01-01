// 상세페이지 꾸러미: 셀러앱 밖에서 만든 상품 사진과 글을 한 번에 옮기는 파일.
// 약속의 정본은 docs/specs/frontend/detail-package.md다. 화면과 파일을 만드는 쪽이 같은 검사를 쓰도록 DOM 없이 둔다.
import {
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  PRODUCT_PICK_CRITERIA_MAX,
  PRODUCT_PICK_CRITERION_MAX_LENGTH,
  type ProductPhotoKind,
} from './benchmark.types.js'
import { COLOR_OPTIONS, type ColorOption, type StemType } from './product.types.js'
import { SALE_ROUND_ITEM_NOTE_MAX_LENGTH } from './sale-round.types.js'
import { textLength } from './text-length.js'
import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASION_LABELS,
  VARIETY_OCCASIONS,
  type VarietyCareGuide,
  type VarietyOccasion,
} from './variety.types.js'

export const DETAIL_PACKAGE_FORMAT = 'greenlove.detail-package'
export const DETAIL_PACKAGE_VERSION = 1
export const DETAIL_PACKAGE_MAX_BYTES = 20 * 1024 * 1024
export const DETAIL_PACKAGE_PHOTO_MAX = 5
export const DETAIL_PACKAGE_PHOTO_MAX_BYTES = 3 * 1024 * 1024
export const DETAIL_PACKAGE_PHOTO_MAX_EDGE = 2048
/** 서버 한도는 없다. 화면에서 줄이 넘치지 않는 길이다. */
export const DETAIL_PACKAGE_NAME_MAX_LENGTH = 30
export const DETAIL_PACKAGE_COLOR_MAX = 3
export const DETAIL_PACKAGE_STEM_TYPES = [
  '외대',
  '쌍대',
  '가지',
  '3대',
] as const satisfies readonly StemType[]
/** 크기 칸마다 넣을 수 있는 가장 큰 값(정수, 1부터). 서버 `ProductSizeDto`와 같다. */
export const DETAIL_PACKAGE_SIZE_MAX = { heightCm: 500, potDiameterCm: 200, bloomCount: 500 } as const

export interface DetailPackageSize {
  heightCm?: number
  potDiameterCm?: number
  bloomCount?: number
}

export interface DetailPackageProduct {
  name?: string
  colors?: ColorOption[]
  stemType?: StemType
  size?: DetailPackageSize
  pickCriteria?: string[]
}

export interface DetailPackageVariety {
  name?: string
  intro?: string
  careGuide?: VarietyCareGuide
  occasions?: VarietyOccasion[]
}

export interface DetailPackagePhoto {
  kind: ProductPhotoKind
  /** 사진 파일에 실제로 적힌 크기(px) */
  width: number
  height: number
  /** JPEG 파일 내용 */
  base64: string
}

export interface DetailPackage {
  /** 파일을 만든 때(ISO 8601, 시간대 포함) */
  createdAt: string
  product: DetailPackageProduct
  variety: DetailPackageVariety
  roundNote?: string
  photos: DetailPackagePhoto[]
  /** 약속에 없어 넣지 않은 칸의 이름(예: `product.price`) */
  unknownFields: string[]
}

/** 어느 칸이 왜 틀렸는지. 사람에게 보일 말은 `describeDetailPackageProblem`이 만든다. */
export type DetailPackageProblem =
  | { reason: 'file-too-large' | 'not-json' | 'not-package' | 'unsupported-version' }
  | { reason: 'missing' | 'wrong-type' | 'blank'; field: string }
  | { reason: 'too-long'; field: string; max: number; actual: number }
  | { reason: 'wrong-count'; field: string; max: number; actual: number }
  | { reason: 'not-allowed' | 'duplicate'; field: string; value: string }
  | { reason: 'out-of-range'; field: string; max: number }
  | {
      reason: 'photo-not-jpeg' | 'photo-too-large' | 'photo-too-long-edge' | 'photo-size-mismatch'
      field: string
    }
  | { reason: 'whole-not-first'; field: string }

export type DetailPackageResult =
  | { ok: true; value: DetailPackage }
  | { ok: false; problem: DetailPackageProblem }

class PackageError extends Error {
  readonly problem: DetailPackageProblem

  constructor(problem: DetailPackageProblem) {
    super(problem.reason)
    this.problem = problem
  }
}

type Fields = Record<string, unknown>

function fail(problem: DetailPackageProblem): never {
  throw new PackageError(problem)
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** UTF-8로 쓴 크기가 한도를 넘는지. 큰 파일을 통째로 복사하지 않고 센다. */
function exceedsBytes(text: string, max: number): boolean {
  if (text.length > max) return true
  let bytes = text.length
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80) continue
    // 서로게이트 쌍은 둘이 합쳐 4바이트다.
    bytes += code < 0x800 || (code >= 0xd800 && code <= 0xdfff) ? 1 : 2
  }
  return bytes > max
}

/** 알고 있는 칸만 남기고, 모르는 칸의 이름을 모은다. */
function readFields(value: unknown, path: string, known: readonly string[], unknown: string[]): Fields {
  if (!isFields(value)) fail({ reason: 'wrong-type', field: path })
  const fields: Fields = {}
  for (const key of Object.keys(value)) {
    if (known.includes(key)) fields[key] = value[key]
    else unknown.push(path ? `${path}.${key}` : key)
  }
  return fields
}

function readText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') fail({ reason: 'wrong-type', field })
  const text = value.trim()
  if (!text) fail({ reason: 'blank', field })
  const actual = textLength(text)
  if (actual > max) fail({ reason: 'too-long', field, max, actual })
  return text
}

function readList(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail({ reason: 'wrong-type', field })
  if (value.length < 1 || value.length > max) {
    fail({ reason: 'wrong-count', field, max, actual: value.length })
  }
  return value
}

function readOneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (typeof value !== 'string') fail({ reason: 'wrong-type', field })
  if (!(allowed as readonly string[]).includes(value)) fail({ reason: 'not-allowed', field, value })
  return value as T
}

function requireDistinct<T extends string>(values: T[], field: string): T[] {
  const repeated = values.find((value, index) => values.indexOf(value) !== index)
  if (repeated !== undefined) fail({ reason: 'duplicate', field, value: repeated })
  return values
}

function readInteger(value: unknown, field: string, max: number): number {
  if (typeof value !== 'number') fail({ reason: 'wrong-type', field })
  if (!Number.isInteger(value) || value < 1 || value > max) fail({ reason: 'out-of-range', field, max })
  return value
}

/** 달력에 있는 날짜인지. Date는 2월 31일을 3월로 넘겨 읽어 따로 본다. */
function isCalendarDate(text: string): boolean {
  const [year, month, day] = text.slice(0, 10).split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

function readCreatedAt(value: unknown): string {
  const field = 'createdAt'
  if (value === undefined) fail({ reason: 'missing', field })
  if (
    typeof value !== 'string' ||
    !ISO_TIME.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    !isCalendarDate(value)
  ) {
    fail({ reason: 'wrong-type', field })
  }
  return value
}

function readProduct(value: unknown, unknown: string[]): DetailPackageProduct {
  const fields = readFields(value, 'product', ['name', 'colors', 'stemType', 'size', 'pickCriteria'], unknown)
  const product: DetailPackageProduct = {}
  if (fields.name !== undefined) {
    product.name = readText(fields.name, 'product.name', DETAIL_PACKAGE_NAME_MAX_LENGTH)
  }
  if (fields.colors !== undefined) {
    const field = 'product.colors'
    const colors = readList(fields.colors, field, DETAIL_PACKAGE_COLOR_MAX)
    product.colors = [...new Set(colors.map((color) => readOneOf(color, field, COLOR_OPTIONS)))]
  }
  if (fields.stemType !== undefined) {
    product.stemType = readOneOf(fields.stemType, 'product.stemType', DETAIL_PACKAGE_STEM_TYPES)
  }
  if (fields.size !== undefined) {
    const keys = ['heightCm', 'potDiameterCm', 'bloomCount'] as const
    const sizeFields = readFields(fields.size, 'product.size', keys, unknown)
    const size: DetailPackageSize = {}
    for (const key of keys) {
      if (sizeFields[key] === undefined) continue
      size[key] = readInteger(sizeFields[key], `product.size.${key}`, DETAIL_PACKAGE_SIZE_MAX[key])
    }
    product.size = size
  }
  if (fields.pickCriteria !== undefined) {
    const field = 'product.pickCriteria'
    const criteria = readList(fields.pickCriteria, field, PRODUCT_PICK_CRITERIA_MAX)
    product.pickCriteria = [
      ...new Set(
        criteria.map((criterion) => readText(criterion, field, PRODUCT_PICK_CRITERION_MAX_LENGTH)),
      ),
    ]
  }
  return product
}

function readVariety(value: unknown, unknown: string[]): DetailPackageVariety {
  const fields = readFields(value, 'variety', ['name', 'intro', 'careGuide', 'occasions'], unknown)
  const variety: DetailPackageVariety = {}
  if (fields.name !== undefined) {
    variety.name = readText(fields.name, 'variety.name', DETAIL_PACKAGE_NAME_MAX_LENGTH)
  }
  if (fields.intro !== undefined) {
    variety.intro = readText(fields.intro, 'variety.intro', VARIETY_INTRO_MAX_LENGTH)
  }
  if (fields.careGuide !== undefined) {
    const keys = ['watering', 'light', 'temperature'] as const
    const careFields = readFields(fields.careGuide, 'variety.careGuide', keys, unknown)
    const careGuide: VarietyCareGuide = {}
    for (const key of keys) {
      if (careFields[key] === undefined) continue
      careGuide[key] = readText(careFields[key], `variety.careGuide.${key}`, VARIETY_CARE_TEXT_MAX_LENGTH)
    }
    variety.careGuide = careGuide
  }
  if (fields.occasions !== undefined) {
    const field = 'variety.occasions'
    variety.occasions = requireDistinct(
      readList(fields.occasions, field, VARIETY_OCCASIONS.length).map((occasion) =>
        readOneOf(occasion, field, VARIETY_OCCASIONS),
      ),
      field,
    )
  }
  return variety
}

/** JPEG 머리 세 바이트(FF D8 FF)의 base64 */
const JPEG_BASE64_HEAD = '/9j/'

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** base64의 index번째 바이트. 전체를 풀지 않고 그 자리만 읽는다. 끝을 넘으면 -1이다. */
function byteAt(base64: string, index: number): number {
  const start = Math.floor(index / 3) * 4 + (index % 3)
  const high = BASE64_CHARS.indexOf(base64.charAt(start) || '=')
  const low = BASE64_CHARS.indexOf(base64.charAt(start + 1) || '=')
  if (high < 0 || low < 0) return -1
  const shift = (index % 3) * 2
  return ((high << (shift + 2)) | (low >> (4 - shift))) & 0xff
}

/** JPEG가 끝 표지(FF D9)로 끝나는 자리. 뒤에 0으로 된 채움이 붙은 것은 받고, 그렇지 않으면 -1이다. */
function jpegEnd(base64: string, size: number): number {
  let end = size
  while (byteAt(base64, end - 1) === 0) end -= 1
  return byteAt(base64, end - 2) === 0xff && byteAt(base64, end - 1) === 0xd9 ? end - 2 : -1
}

/**
 * JPEG의 표지를 차례로 건너뛰어 크기 표지(SOF)에 적힌 가로·세로를 읽는다. 회전 정보(EXIF)는 보지 않는다.
 * 크기 표지, 그림 자료의 시작(SOS), 끝 표지가 차례로 온전히 있어야 한다. 잘렸거나 빠졌으면 null이다.
 */
function readJpegSize(base64: string, bytes: number): { width: number; height: number } | null {
  const uint16At = (index: number) => byteAt(base64, index) * 256 + byteAt(base64, index + 1)
  const end = jpegEnd(base64, bytes)
  let size: { width: number; height: number } | null = null
  let index = 2
  while (index + 4 <= end && byteAt(base64, index) === 0xff) {
    const marker = byteAt(base64, index + 1)
    // 표지 앞에는 채움 바이트(FF)가 더 올 수 있다.
    if (marker === 0xff) {
      index += 1
      continue
    }
    // 길이가 없는 표지는 그림 자료가 시작되기 전에 올 수 없다.
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd9)) return null
    const length = uint16At(index + 2)
    const next = index + 2 + length
    if (length < 2 || next > end) return null
    // SOS의 길이는 색 성분(1~4개)마다 2바이트씩 늘어난다. 그 뒤에 그림 자료가 한 바이트라도 있어야 한다.
    if (marker === 0xda) {
      const components = byteAt(base64, index + 4)
      const isWhole = components >= 1 && components <= 4 && length === 6 + components * 2
      return isWhole && next < end ? size : null
    }
    // C0~CF 가운데 C4(허프만 표)·C8(예약)·CC(산술 부호화 조건)는 크기 표지가 아니다.
    if (marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = uint16At(index + 5)
      const width = uint16At(index + 7)
      // 길이는 색 성분마다 3바이트씩 늘어난다.
      if (length < 11 || length !== 8 + byteAt(base64, index + 9) * 3) return null
      if (width === 0 || height === 0) return null
      size = { width, height }
    }
    index = next
  }
  return null
}

function readPhoto(value: unknown, index: number, unknown: string[]): DetailPackagePhoto {
  const path = `photos[${index}]`
  const fields = readFields(value, path, ['kind', 'mime', 'width', 'height', 'base64'], unknown)
  for (const key of ['kind', 'base64']) {
    if (fields[key] === undefined) fail({ reason: 'missing', field: `${path}.${key}` })
  }
  const kind = readOneOf(fields.kind, `${path}.kind`, PRODUCT_PHOTO_KINDS)
  const { base64 } = fields
  if (typeof base64 !== 'string') fail({ reason: 'wrong-type', field: `${path}.base64` })
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  if (
    (fields.mime !== undefined && fields.mime !== 'image/jpeg') ||
    !base64.startsWith(JPEG_BASE64_HEAD) ||
    base64.length % 4 !== 0 ||
    // 긴 글자에서 되돌아보지 않도록 틀린 글자 하나를 찾는다.
    /[^A-Za-z0-9+/]/.test(padding ? base64.slice(0, -padding) : base64)
  ) {
    fail({ reason: 'photo-not-jpeg', field: path })
  }
  const bytes = (base64.length / 4) * 3 - padding
  if (bytes > DETAIL_PACKAGE_PHOTO_MAX_BYTES) {
    fail({ reason: 'photo-too-large', field: path })
  }
  const size = readJpegSize(base64, bytes)
  if (!size) fail({ reason: 'photo-not-jpeg', field: path })
  if (Math.max(size.width, size.height) > DETAIL_PACKAGE_PHOTO_MAX_EDGE) {
    fail({ reason: 'photo-too-long-edge', field: path })
  }
  for (const key of ['width', 'height'] as const) {
    if (fields[key] !== undefined && fields[key] !== size[key]) {
      fail({ reason: 'photo-size-mismatch', field: path })
    }
  }
  return { kind, ...size, base64 }
}

function readPhotos(value: unknown, unknown: string[]): DetailPackagePhoto[] {
  if (value === undefined) fail({ reason: 'missing', field: 'photos' })
  const photos = readList(value, 'photos', DETAIL_PACKAGE_PHOTO_MAX).map((photo, index) =>
    readPhoto(photo, index, unknown),
  )
  requireDistinct(
    photos.map((photo) => photo.kind),
    'photos',
  )
  const whole = photos.findIndex((photo) => photo.kind === 'whole')
  if (whole > 0) fail({ reason: 'whole-not-first', field: `photos[${whole}]` })
  return photos
}

/**
 * 꾸러미 파일의 글자를 읽고 약속의 규칙을 모두 검사한다. 틀린 곳이 여럿이면 처음 만난 하나를 알린다.
 * 글은 앞뒤 공백을 걷고, 색과 고르는 기준의 겹친 값은 하나로 합친다.
 * 없는 칸은 결과에도 없다. 약속에 없는 칸은 파일을 물리치지 않고 `unknownFields`로 알린다.
 */
export function readDetailPackage(text: string): DetailPackageResult {
  try {
    if (exceedsBytes(text, DETAIL_PACKAGE_MAX_BYTES)) fail({ reason: 'file-too-large' })
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      fail({ reason: 'not-json' })
    }
    if (!isFields(parsed) || parsed.format !== DETAIL_PACKAGE_FORMAT) fail({ reason: 'not-package' })
    if (parsed.version !== DETAIL_PACKAGE_VERSION) fail({ reason: 'unsupported-version' })

    const unknownFields: string[] = []
    const fields = readFields(
      parsed,
      '',
      ['format', 'version', 'createdAt', 'product', 'variety', 'roundNote', 'photos'],
      unknownFields,
    )
    const value: DetailPackage = {
      createdAt: readCreatedAt(fields.createdAt),
      product: fields.product === undefined ? {} : readProduct(fields.product, unknownFields),
      variety: fields.variety === undefined ? {} : readVariety(fields.variety, unknownFields),
      photos: readPhotos(fields.photos, unknownFields),
      unknownFields,
    }
    if (fields.roundNote !== undefined) {
      value.roundNote = readText(fields.roundNote, 'roundNote', SALE_ROUND_ITEM_NOTE_MAX_LENGTH)
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof PackageError) return { ok: false, problem: error.problem }
    throw error
  }
}

const FIELD_LABELS: Record<string, string> = {
  createdAt: '만든 때',
  product: '상품',
  'product.name': '상품명',
  'product.colors': '색상',
  'product.stemType': '출하 형태',
  'product.size': '크기',
  'product.size.heightCm': '높이',
  'product.size.potDiameterCm': '화분 지름',
  'product.size.bloomCount': '송이 수',
  'product.pickCriteria': '고르는 기준',
  variety: '품종',
  'variety.name': '품종 이름',
  'variety.intro': '품종 소개',
  'variety.careGuide': '키우는 법',
  'variety.careGuide.watering': '물 주기',
  'variety.careGuide.light': '빛',
  'variety.careGuide.temperature': '온도',
  'variety.occasions': '이럴 때 좋아요',
  roundNote: '이번 회차 한마디',
  photos: '사진',
}
const PHOTO_FIELD_LABELS: Record<string, string> = {
  kind: '종류',
  base64: '내용',
}

/** 화면의 칸 이름. 사진은 "2번째 사진"처럼 부른다. */
function fieldLabel(field: string): string {
  const photo = /^photos\[(\d+)\](?:\.(\w+))?$/.exec(field)
  if (!photo) return FIELD_LABELS[field] ?? field
  const label = `${Number(photo[1]) + 1}번째 사진`
  return photo[2] ? `${label}의 ${PHOTO_FIELD_LABELS[photo[2]] ?? photo[2]}` : label
}

function valueLabel(value: string): string {
  const label =
    PRODUCT_PHOTO_KIND_LABELS[value as ProductPhotoKind] ??
    VARIETY_OCCASION_LABELS[value as VarietyOccasion] ??
    value
  return label.length > 20 ? `${label.slice(0, 20)}…` : label
}

const MB = 1024 * 1024

/** 틀린 이유를 사람에게 보일 한 문장으로 바꾼다. */
export function describeDetailPackageProblem(problem: DetailPackageProblem): string {
  switch (problem.reason) {
    case 'file-too-large':
      return `파일이 ${DETAIL_PACKAGE_MAX_BYTES / MB}MB보다 커요.`
    case 'not-json':
      return '상세페이지 파일이 아니거나 파일이 잘렸어요.'
    case 'not-package':
      return '상세페이지 파일이 아니에요.'
    case 'unsupported-version':
      return '이 셀러앱이 읽을 수 없는 판의 파일이에요.'
    case 'missing':
      return `파일에 '${fieldLabel(problem.field)}' 칸이 없어요.`
    case 'wrong-type':
      return `'${fieldLabel(problem.field)}' 칸의 값이 잘못됐어요.`
    case 'blank':
      return `'${fieldLabel(problem.field)}' 칸에 빈 글이 들어 있어요.`
    case 'too-long':
      return `'${fieldLabel(problem.field)}' 칸은 ${problem.max}자까지예요. 파일에는 ${problem.actual}자가 있어요.`
    case 'wrong-count':
      return `'${fieldLabel(problem.field)}' 칸은 1개부터 ${problem.max}개까지예요. 파일에는 ${problem.actual}개가 있어요.`
    case 'not-allowed':
      return `'${fieldLabel(problem.field)}' 칸에 쓸 수 없는 값이 있어요: ${valueLabel(problem.value)}`
    case 'duplicate':
      return `'${fieldLabel(problem.field)}' 칸에 같은 값이 두 번 있어요: ${valueLabel(problem.value)}`
    case 'out-of-range':
      return `'${fieldLabel(problem.field)}' 칸은 1부터 ${problem.max}까지의 정수여야 해요.`
    case 'photo-not-jpeg':
      return `${fieldLabel(problem.field)}이 JPEG 사진이 아니에요.`
    case 'photo-too-large':
      return `${fieldLabel(problem.field)}이 ${DETAIL_PACKAGE_PHOTO_MAX_BYTES / MB}MB보다 커요.`
    case 'photo-too-long-edge':
      return `${fieldLabel(problem.field)}의 긴 변이 ${DETAIL_PACKAGE_PHOTO_MAX_EDGE}px보다 길어요.`
    case 'photo-size-mismatch':
      return `${fieldLabel(problem.field)}에 적힌 가로·세로가 실제 사진과 달라요.`
    case 'whole-not-first':
      return `'${PRODUCT_PHOTO_KIND_LABELS.whole}' 사진은 맨 앞에 있어야 해요.`
  }
}
