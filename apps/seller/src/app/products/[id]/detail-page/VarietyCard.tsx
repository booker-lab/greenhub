import { VARIETY_OCCASION_LABELS, type Variety } from '@greenhub/shared';
import type { ReactNode } from 'react';
import { HINT, INNER_BOX, InfoList, SUB_BUTTON } from '@/components/form-parts';
import { StatusChip } from '@/components/StatusChip';
import { CardLink, WorkCard } from '@/components/WorkCard';
import { Button } from '../../../../components/Button';
import type { DetailFill } from '../../_components/detailFill';

const CARE_LABELS = [
  ['watering', '물 주기'],
  ['light', '빛'],
  ['temperature', '온도'],
] as const;

/** 품종 도감에서 온 글. 같은 품종의 모든 상품이 함께 쓰므로 여기서는 읽기만 한다. */
export function VarietyCard({
  variety,
  failed,
  state,
  hasVariety,
  editHref,
  canEditVariety,
  onRetry,
}: {
  /** undefined는 아직 모름(읽는 중이거나 실패), null은 도감에 없는 품종이다. */
  variety: Variety | null | undefined;
  failed: boolean;
  state: DetailFill['variety'];
  hasVariety: boolean;
  /** 품종을 고르는 상품 수정 화면. */
  editHref: string;
  /** 도감은 관리자만 고친다. */
  canEditVariety: boolean;
  onRetry: () => void;
}) {
  return (
    <WorkCard
      title={`${variety?.name ? `${variety.name} ` : ''}품종 소개·키우는 법`}
      aside={
        state !== 'unknown' && (
          <StatusChip tone={state === 'filled' ? 'go' : 'prep'}>
            {state === 'filled' ? '채움' : '남음'}
          </StatusChip>
        )
      }
    >
      <div className="mt-1.5 flex flex-col items-start gap-3">
        <VarietyBody variety={variety} failed={failed} hasVariety={hasVariety} onRetry={onRetry} />
        {!hasVariety && <CardLink href={editHref}>품종 고르러 가기</CardLink>}
        {hasVariety && canEditVariety && (
          <CardLink href="/admin/varieties">품종 도감 고치기</CardLink>
        )}
        {hasVariety && !canEditVariety && state === 'empty' && (
          <p className={HINT}>도감 글은 Green Love가 써요.</p>
        )}
      </div>
    </WorkCard>
  );
}

function VarietyBody({
  variety,
  failed,
  hasVariety,
  onRetry,
}: {
  variety: Variety | null | undefined;
  failed: boolean;
  hasVariety: boolean;
  onRetry: () => void;
}): ReactNode {
  if (!hasVariety) {
    return <p className={HINT}>아직 품종을 고르지 않았어요. 품종을 고르면 도감의 글이 들어와요.</p>;
  }
  if (variety === undefined && !failed) {
    return <p className={HINT}>품종 도감을 불러오고 있어요.</p>;
  }
  if (variety === undefined) {
    return (
      <>
        <p className={HINT}>품종 도감을 불러오지 못했어요.</p>
        <Button type="button" variant="light" className={SUB_BUTTON} onClick={onRetry}>
          다시 불러오기
        </Button>
      </>
    );
  }
  if (variety === null) {
    return (
      <p className={HINT}>고른 품종이 도감에 없어요. 상품 정보에서 품종을 다시 골라 주세요.</p>
    );
  }
  const care = CARE_LABELS.flatMap(([key, label]) => {
    const value = variety.careGuide?.[key]?.trim();
    return value ? [{ label, value }] : [];
  });
  const occasions = (variety.occasions ?? []).flatMap((key) => VARIETY_OCCASION_LABELS[key] ?? []);
  return (
    <>
      <p className={HINT}>품종 도감에서 가져왔어요. 이 품종을 쓰는 모든 상품에 똑같이 보여요.</p>
      <div className={`${INNER_BOX} flex w-full flex-col gap-3`}>
        <p className="m-0 whitespace-pre-line break-keep [overflow-wrap:anywhere]">
          {variety.intro?.trim() || (
            <span className="text-muted-foreground">소개가 아직 없어요.</span>
          )}
        </p>
        {care.length > 0 ? (
          <dl className="m-0 flex flex-col gap-2 text-sm">
            {care.map(({ label, value }) => (
              <div key={label} className="flex gap-3">
                <dt className="w-12 shrink-0 font-bold">{label}</dt>
                <dd className="m-0 min-w-0 break-keep [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={HINT}>키우는 법이 아직 없어요.</p>
        )}
        {occasions.length > 0 && (
          <InfoList rows={[{ label: '이럴 때 좋아요', value: occasions.join(', ') }]} />
        )}
      </div>
    </>
  );
}
