import type { Product, Variety } from '@greenhub/shared';
import { Badge } from '@greenhub/ui/components/badge';
import { HideOnErrorImage } from '@/components/ResilientImage';
import { flowerLookRows } from '@/lib/dogam-label';
import { isFeatureOn } from '@/lib/features';

interface Props {
  product: Product;
  variety: Variety | null;
  /** 분류·이름·원래 가격 묶음. 회차 상품은 회차 패널이 대신 보여주므로 false로 숨긴다. */
  showSummary?: boolean;
}

export default function ProductInfo({ product, variety, showSummary = true }: Props) {
  const isGroup = product.saleType === 'group';
  const headline = product.content?.headline ?? null;
  const description = product.content?.description ?? product.description ?? null;
  const displayColors = product.selection?.colors ?? product.colors ?? [];

  // "이 꽃의 모습" 표(design-direction.md §4.3): 값이 있는 줄만 남는다.
  const lookRows = flowerLookRows(product);

  // Mantine Stack(gap 0·px md·pt lg)·Text(16/1.55)·Title order 2(26px·줄 높이 1.35)·Badge sm·Divider(gray-3) 계산값
  return (
    <div className="flex flex-col gap-0 px-4 pt-5">
      {headline && (
        <p
          className="m-0 mb-2.5"
          style={{
            fontSize: 'var(--font-size-xl)',
            fontWeight: 'var(--fw-bold)',
            // 초록은 행동에만 쓴다(design-direction §3.1). 소개 문장은 검정이다(2026-12-02).
            color: 'var(--color-text)',
            lineHeight: 1.3,
          }}
        >
          {headline}
        </p>
      )}

      {showSummary && (
        <>
          <div className="mb-5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              {isGroup && <Badge size="sm">공동구매</Badge>}
              <Badge variant="secondary" size="sm">
                {product.category === 'cut_flower'
                  ? '절화'
                  : product.category === 'orchid'
                    ? '난'
                    : '관엽'}
              </Badge>
            </div>
            <h2
              className="m-0 text-[26px] leading-[1.35]"
              style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-text)' }}
            >
              {product.name}
            </h2>
            <p
              className="m-0 leading-[1.55]"
              style={{
                fontSize: 'var(--font-size-xl)',
                fontWeight: 'var(--fw-bold)',
                color: 'var(--color-text)',
              }}
            >
              {product.price.toLocaleString()}원
            </p>
          </div>

          <hr className="m-0 mb-5 h-0 border-0 border-t border-solid border-ui-gray-3" />
        </>
      )}

      {lookRows.length > 0 && (
        // 테두리 없는 연회색 면(design-direction.md §3.1). 이름–값 2열 표라 dl로 쓴다.
        <div
          className="mb-4 p-4"
          style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
        >
          <h2
            className="m-0 mb-3 leading-[1.55]"
            style={{
              fontSize: 'var(--font-size-sm)',
              fontWeight: 'var(--fw-bold)',
              color: 'var(--color-text)',
            }}
          >
            이 꽃의 모습
          </h2>
          <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            {lookRows.map(({ label, value }) => (
              <div key={label} className="contents">
                <dt
                  className="m-0 leading-[1.55]"
                  style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
                >
                  {label}
                </dt>
                <dd
                  className="m-0 leading-[1.55]"
                  style={{
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 'var(--fw-bold)',
                    color: 'var(--color-text)',
                  }}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {product.varietyId && (
        <div className="mb-5">
          <p
            className="m-0 mb-3 leading-[1.55]"
            style={{
              fontWeight: 'var(--fw-bold)',
              fontSize: 'var(--font-size-sm)',
              color: 'var(--color-text)',
            }}
          >
            상품 정보
          </p>
          <div className="flex flex-col gap-1.5">
            {(
              [
                variety ? ['품종', variety.name] : null,
                displayColors.length > 0 ? ['색상', displayColors.join(' · ')] : null,
                variety ? ['추천 관상 기간', variety.bloomDuration] : null,
                product.selection?.bundleUnit ? ['판매 단위', product.selection.bundleUnit] : null,
                product.selection?.stemType ? ['출하 형태', product.selection.stemType] : null,
              ] as ([string, string] | null)[]
            )
              .filter((r): r is [string, string] => r !== null)
              .map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-wrap items-center justify-between gap-4"
                  style={{ borderBottom: '1px solid var(--color-surface-muted)', paddingBottom: 6 }}
                >
                  <p
                    className="m-0 leading-[1.55]"
                    style={{
                      fontSize: 'var(--font-size-sm)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {label}
                  </p>
                  <p
                    className="m-0 leading-[1.55]"
                    style={{
                      fontSize: 'var(--font-size-sm)',
                      fontWeight: 'var(--fw-bold)',
                      color: 'var(--color-text)',
                    }}
                  >
                    {value}
                  </p>
                </div>
              ))}
          </div>
        </div>
      )}

      {description && (
        <p
          className="m-0 mb-5"
          style={{
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-text-secondary)',
            lineHeight: 1.7,
            whiteSpace: 'pre-line',
          }}
        >
          {description}
        </p>
      )}

      {/* 상세 사진 정리(detail-images): 위 사진 넘김에 이미 나온 사진은 다시 보여주지 않는다. */}
      {(product.images?.length ?? 0) > 0 && !isFeatureOn('detail-images') && (
        <div className="-mx-4 mb-5">
          {product.images?.map((src, i) => (
            <HideOnErrorImage
              key={i}
              src={src}
              alt={`${product.name} 상세 ${i + 1}`}
              loading="lazy"
              style={{ width: '100%', display: 'block' }}
            />
          ))}
        </div>
      )}

      {displayColors.length > 0 && !(isFeatureOn('detail-images') && product.varietyId) && (
        <div className="mb-5 flex flex-wrap items-center gap-2.5" style={{ flexWrap: 'wrap' }}>
          {displayColors.map((color) => (
            // 색상 태그: 장바구니 "회차 가격" 태그와 같은 연회색 면 + 검정 13px 굵은 글자(design-standard §3).
            // 공용 Badge sm(10px·회색 글자 대비 3.3:1)은 글자 크기와 대비 기준에 못 미쳐 쓰지 않는다.
            <span
              key={color}
              style={{
                background: 'var(--color-surface-muted)',
                borderRadius: 'var(--radius-tag)',
                color: 'var(--color-text)',
                display: 'inline-block',
                fontSize: 'var(--font-size-xs)',
                fontWeight: 'var(--fw-bold)',
                lineHeight: '20px',
                padding: '2px 7px',
              }}
            >
              {color}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
