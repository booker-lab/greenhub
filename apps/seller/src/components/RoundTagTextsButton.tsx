'use client';

import type { RoundTagTextRow, SaleRound } from '@greenhub/shared';
import { Download } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { notify } from '@/components/AppToaster';
import { apiJson } from '@/lib/api';
import { downloadCsv } from '@/lib/download-csv';
import { buildTagTextCsv, buildTagTextsPath, tagTextCsvFileName } from '@/lib/round-tag-texts';
import { Button } from './Button';
import { SUB_BUTTON } from './form-parts';

// 회차 문구 택 CSV 내려받기. 포장 라벨처럼 회차 마감 뒤 한 번에 뽑는다(마감 전에는 고객이 취소할 수 있다).
export function RoundTagTextsButton({
  round,
}: {
  round: Pick<SaleRound, 'id' | 'name' | 'storeId' | 'schedule'>;
}) {
  const { data: session } = useSession();
  const token = session?.user.accessToken;
  const [loading, setLoading] = useState(false);

  const download = async () => {
    if (!token || loading) return;
    setLoading(true);
    try {
      const rows = await apiJson<RoundTagTextRow[]>(
        buildTagTextsPath(round.storeId, round.id),
        token,
      );
      if (rows.length === 0) {
        notify({ color: 'yellow', message: '문구 택을 고른 주문이 아직 없어요.' });
        return;
      }
      downloadCsv(
        buildTagTextCsv(rows, round.schedule.deliveryStartAt),
        tagTextCsvFileName(round.name),
      );
      notify({ message: `택 문구 ${rows.length}개를 내려받았어요.` });
    } catch {
      notify({ color: 'red', message: '택 문구를 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      variant="outline-gray"
      className={SUB_BUTTON}
      onClick={() => void download()}
      disabled={!token || loading}
    >
      <Download className="size-4" data-icon="inline-start" />
      {loading ? '불러오는 중…' : '택 문구 CSV 내려받기'}
    </Button>
  );
}
