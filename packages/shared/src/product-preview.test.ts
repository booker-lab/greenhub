import { describe, expect, it } from 'vitest'
import { PRODUCT_PREVIEW_UPDATE, parseProductPreviewUpdate } from './product-preview.js'

const photo = 'https://example.test/a.jpg'

describe('parseProductPreviewUpdate', () => {
  it('화면이 쓰는 칸만 골라 읽는다', () => {
    const data = parseProductPreviewUpdate({
      type: PRODUCT_PREVIEW_UPDATE,
      data: {
        product: {
          name: 'V3',
          price: 45000,
          category: 'orchid',
          images: [photo],
          photoByKind: { whole: photo, closeup: 'https://example.test/gone.jpg' },
          pickCriteria: ['꽃대가 두 줄기인 화분', ' '],
          size: { heightCm: 60, potDiameterCm: 0 },
          selection: { stemType: '쌍대', colors: ['화이트'] },
          content: { headline: 'AI 문구' },
        },
        variety: { name: 'V3', intro: '흰 꽃', notes: '내부 메모', occasions: ['celebration'] },
        roundNote: '골라 올게요.',
        storeName: '디어 오키드',
      },
    })
    expect(data).toEqual({
      product: {
        name: 'V3',
        category: 'orchid',
        price: 45000,
        images: [photo],
        photoByKind: { whole: photo },
        pickCriteria: ['꽃대가 두 줄기인 화분'],
        size: { heightCm: 60 },
        selection: { stemType: '쌍대' },
        careGuide: undefined,
        notice: undefined,
      },
      variety: { name: 'V3', intro: '흰 꽃', careGuide: undefined, occasions: ['celebration'] },
      roundNote: '골라 올게요.',
      storeName: '디어 오키드',
    })
  })

  it('다른 메시지와 상품이 없는 메시지는 null이다', () => {
    for (const message of [
      null,
      'text',
      [],
      { type: 'other', data: { product: {} } },
      { type: PRODUCT_PREVIEW_UPDATE },
      { type: PRODUCT_PREVIEW_UPDATE, data: { product: [] } },
    ]) {
      expect(parseProductPreviewUpdate(message)).toBeNull()
    }
  })

  it('비어 있거나 모양이 다른 값은 빈 상품으로 읽고, 웹 주소가 아닌 사진은 버린다', () => {
    const data = parseProductPreviewUpdate({
      type: PRODUCT_PREVIEW_UPDATE,
      data: {
        product: {
          name: 3,
          price: Number.NaN,
          images: ['javascript:alert(1)', 'data:image/png;base64,AA', null],
          pickCriteria: 'x',
        },
        variety: 'V3',
      },
    })
    expect(data?.product).toMatchObject({ name: '', price: 0, images: [], photoByKind: {}, pickCriteria: [] })
    expect(data).toMatchObject({ variety: null, roundNote: null, storeName: null })
  })
})
