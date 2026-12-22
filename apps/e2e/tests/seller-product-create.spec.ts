import { test, expect } from '@playwright/test'
import { AUTH_STATE_PATH } from './_helpers/auth'

const BASE = process.env['SELLER_BASE'] ?? 'https://seller.greenlove.co.kr'

test.describe('셀러 상품 등록 — 공개', () => {
  test('미인증 접근 시 login 리디렉션', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page).toHaveURL(/login|signin|auth/, { timeout: 10_000 })
  })

  test('미인증 상품 목록 접근 시 login 리디렉션', async ({ page }) => {
    await page.goto(`${BASE}/products`)
    await expect(page).toHaveURL(/login|signin|auth/, { timeout: 10_000 })
  })
})

// ── 인증 후 기능 검증 ────────────────────────────────────────────────

const sellerEmail = process.env['TEST_SELLER_EMAIL']
const sellerPassword = process.env['TEST_SELLER_PASSWORD']
const skipAuth = !sellerEmail || !sellerPassword

test.describe('셀러 상품 등록 — 인증 화면', () => {
  // #CL-23: globalSetup이 발급한 세션 쿠키 재사용 — spec별 로그인 호출 제거
  test.use({ storageState: AUTH_STATE_PATH })

  test.skip(skipAuth, '환경변수 TEST_SELLER_EMAIL / TEST_SELLER_PASSWORD 필요')

  test('상품 등록 폼 — 한 화면의 구역과 저장 버튼 렌더링', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })

    for (const label of ['상품명', '카테고리', '출하 형태', '색상', '가격', '고르는 기준']) {
      await expect(page.getByText(label).first()).toBeVisible()
    }
    await expect(page.getByPlaceholder('가격')).toBeVisible()
    await expect(page.getByRole('button', { name: '등록하기', exact: true })).toBeVisible()
    // AI 미리보기·판매자 메모 단계는 화면에서 빠졌다.
    await expect(page.getByText('AI 미리보기')).toHaveCount(0)
    await expect(page.getByText('판매자 메모')).toHaveCount(0)
  })

  test('한 화면 — 상품명 입력 필드 및 카테고리 버튼 렌더링', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })

    // 상품명 입력 필드
    await expect(page.locator('input[placeholder="상품명"]')).toBeVisible()

    // 카테고리 버튼 3개 (경매 부류·관리 난이도 글자와 겹치지 않게 버튼 역할과 정확한 이름으로 찾는다)
    await expect(page.getByRole('button', { name: '절화', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '난', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '관엽', exact: true })).toBeVisible()
  })

  test('상품명 미입력 시 등록하기에서 유효성 오류 표시', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })

    // 상품명을 비워 두고 바로 저장
    await page.getByRole('button', { name: '등록하기', exact: true }).click()
    await expect(page.locator('text=상품명을 입력해주세요')).toBeVisible({ timeout: 5_000 })
  })

  test('한 화면 — 상품명 입력 후 색상이 없으면 등록하기에서 오류 표시', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })

    await page.fill('input[placeholder="상품명"]', '테스트 장미')
    // 단계 이동 없이 같은 화면에 색상 선택이 있다.
    await expect(page.locator('text=레드').first()).toBeVisible()
    await page.getByRole('button', { name: '등록하기', exact: true }).click()
    await expect(page.locator('text=색상을 하나 이상 선택해주세요')).toBeVisible({ timeout: 5_000 })
  })

  test('임시저장 — 클릭 후 "저장됨 ✓" 피드백 표시', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })

    await page.locator('text=임시저장').click()
    await expect(page.locator('text=저장됨 ✓')).toBeVisible({ timeout: 3_000 })
  })

  test('초기화 — 버튼 클릭 시 입력을 비운다', async ({ page }) => {
    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })

    await page.fill('input[placeholder="상품명"]', '테스트 상품')
    await page.locator('text=초기화').click()

    // 상품명 필드가 비워져야 함
    await expect(page.locator('input[placeholder="상품명"]')).toHaveValue('')
  })

  test('JS 에러 없음 — 페이지 로드 후 500ms 대기', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))

    await page.goto(`${BASE}/products/new`)
    await expect(page.locator('text=상품 등록')).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(500)

    expect(errors.filter((e) => !e.includes('hydration'))).toHaveLength(0)
  })
})
