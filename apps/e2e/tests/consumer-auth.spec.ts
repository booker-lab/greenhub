import { test, expect } from '@playwright/test'
import { readConsumerFeatures } from './_helpers/consumer-features'

const BASE = process.env['CONSUMER_BASE'] ?? 'https://greenlove.co.kr'

// E2E_TEST=true 시에만 이메일 폼이 렌더링됨 (NEXT_PUBLIC_E2E_TEST 게이팅)
const skipEmailForm = process.env['E2E_TEST'] !== 'true'

test.describe('Consumer — 인증 플로우', () => {
  test('/login — 카카오 로그인 버튼 렌더링', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await page.waitForLoadState('networkidle')

    await expect(page.getByRole('heading', { name: 'Green Love' })).toBeVisible()
    await expect(page.getByText('카카오로 시작하기')).toBeVisible()
  })

  test('/login — 이메일 폼 렌더링 (E2E_TEST 전용)', async ({ page }) => {
    test.skip(skipEmailForm, 'NEXT_PUBLIC_E2E_TEST=true 설정 및 배포 필요')
    await page.goto(`${BASE}/login`)
    await page.waitForLoadState('networkidle')

    await expect(page.getByLabel('이메일')).toBeVisible()
    await expect(page.getByLabel('비밀번호')).toBeVisible()
    await expect(page.getByRole('button', { name: '로그인' })).toBeVisible()
  })

  test('/login — 잘못된 이메일 형식 → 브라우저 유효성 에러 (submit 차단)', async ({ page }) => {
    test.skip(skipEmailForm, 'NEXT_PUBLIC_E2E_TEST=true 설정 및 배포 필요')
    await page.goto(`${BASE}/login`)
    await page.waitForLoadState('networkidle')

    await page.getByLabel('이메일').fill('invalid-email')
    await page.getByLabel('비밀번호').fill('password123')
    await page.getByRole('button', { name: '로그인' }).click()

    // HTML5 type="email" 유효성 검사로 form submit이 차단되어 URL 변경 없음
    await expect(page).toHaveURL(/\/login/)
  })

  test('/login — 잘못된 자격증명 → 에러 메시지 표시', async ({ page }) => {
    test.skip(skipEmailForm, 'NEXT_PUBLIC_E2E_TEST=true 설정 및 배포 필요')
    await page.goto(`${BASE}/login`)
    await page.waitForLoadState('networkidle')

    await page.getByLabel('이메일').fill('wrong@example.com')
    await page.getByLabel('비밀번호').fill('wrongpassword')
    await page.getByRole('button', { name: '로그인' }).click()

    await expect(
      page.getByText('이메일 또는 비밀번호가 맞지 않아요.')
    ).toBeVisible({ timeout: 10_000 })
  })

  // 기대값은 배포된 빌드의 비회원 장바구니(guest-cart) 토글로 갈린다(홈의 greenhub-features meta로 판정).
  test('/cart — 비로그인 시 토글에 맞게 로그인 또는 비회원 장바구니', async ({ page }) => {
    const features = await readConsumerFeatures(page, BASE)
    await page.goto(`${BASE}/cart`)
    await page.waitForLoadState('networkidle')

    if (features.isOn('guest-cart')) {
      // 켜짐: 로그인 없이 장바구니가 열린다(주문할 때만 로그인).
      await expect(page).toHaveURL(/\/cart$/)
      await expect(page.getByText('장바구니가 비어 있어요.')).toBeVisible()
      await expect(page.getByText('카카오로 시작하기')).toHaveCount(0)
    } else {
      await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fcart$/)
      await expect(page.getByRole('heading', { name: 'Green Love' })).toBeVisible()
    }
  })

  test('/checkout — 비로그인 시 /login으로 리디렉트', async ({ page }) => {
    await page.goto(`${BASE}/checkout?from=cart`)
    await page.waitForLoadState('networkidle')

    await expect(page).toHaveURL(/\/login/)
  })

  test('/login — callbackUrl 파라미터 오픈 리디렉트 방어', async ({ page }) => {
    await page.goto(`${BASE}/login?callbackUrl=https://evil.com`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('heading', { name: 'Green Love' })).toBeVisible()
  })
})
