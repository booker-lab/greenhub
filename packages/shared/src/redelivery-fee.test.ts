import { describe, expect, it } from 'vitest'
import { isChargeableRedeliveryFee, MAX_REDELIVERY_FEE_KRW } from './redelivery-fee.js'

describe('재배송비 상한', () => {
  it('한 번에 10,000원까지다', () => {
    expect(MAX_REDELIVERY_FEE_KRW).toBe(10_000)
    expect(isChargeableRedeliveryFee(1)).toBe(true)
    expect(isChargeableRedeliveryFee(10_000)).toBe(true)
  })

  it.each([0, -1, 10_001, 1500.5, '3000', null, undefined, Number.NaN])(
    '%p은 재배송비로 매길 수 없다',
    (value) => {
      expect(isChargeableRedeliveryFee(value)).toBe(false)
    },
  )
})
