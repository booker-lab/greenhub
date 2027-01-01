'use client';

import { Input } from '@greenhub/ui/components/input';
import { Textarea } from '@greenhub/ui/components/textarea';
import type { Dispatch, SetStateAction } from 'react';
import type { AdminBanner } from '@/hooks/useAdmin';
import { Field, FieldLabel } from '../../../../components/Field';
import { WorkCard } from '../../../../components/WorkCard';

interface BannerTextSectionProps {
  form: AdminBanner;
  setForm: Dispatch<SetStateAction<AdminBanner>>;
}

export function BannerTextSection({ form, setForm }: BannerTextSectionProps) {
  return (
    <WorkCard title="텍스트">
      <div className="mt-3">
        <div className="flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor="banner-tag">태그 문구</FieldLabel>
            <Input
              id="banner-tag"
              placeholder="예: 산지 직배송"
              value={form.tagText ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, tagText: e.target.value }))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="banner-headline">헤드라인</FieldLabel>
            <Textarea
              id="banner-headline"
              placeholder="예: 오늘 수확한&#10;싱그러운 식물을&#10;집에서 만나보세요"
              autosize
              minRows={2}
              value={form.headline ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="banner-subtext">서브텍스트</FieldLabel>
            <Textarea
              id="banner-subtext"
              placeholder="예: 시중가 대비 최대 30% 저렴하게"
              autosize
              minRows={2}
              value={form.subText ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, subText: e.target.value }))}
            />
          </Field>
        </div>
      </div>
    </WorkCard>
  );
}
