import { describe, expect, it } from 'vitest'
import { isOrderAcquisitionSource, ORDER_ACQUISITION_SOURCES } from './order.types.js'

describe('손님이 온 곳 값', () => {
  it('주문 API·소비자 앱·판매자 앱이 함께 쓰는 값은 다섯이다', () => {
    expect(ORDER_ACQUISITION_SOURCES).toEqual(['carrot', 'instagram', 'kakao', 'direct', 'unknown'])
  })

  it('정해진 값만 온 곳으로 본다', () => {
    for (const source of ORDER_ACQUISITION_SOURCES) expect(isOrderAcquisitionSource(source)).toBe(true)
    for (const value of ['ig', 'Carrot', '', 'constructor', null, undefined, 1, ['carrot']]) {
      expect(isOrderAcquisitionSource(value)).toBe(false)
    }
  })
})
