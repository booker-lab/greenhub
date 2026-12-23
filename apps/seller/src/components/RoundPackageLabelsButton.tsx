'use client';

import type { RoundPackageLabelRow, SaleRound } from '@greenhub/shared';
import { Download } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { notify } from '@/components/AppToaster';
import { apiJson } from '@/lib/api';
import {
  buildPackageLabelCsv,
  buildPackageLabelsPath,
  packageLabelCsvFileName,
} from '@/lib/round-package-labels';
import { Button } from './Button';
import { SUB_BUTTON } from './form-parts';

// 회차 포장 라벨 CSV 내려받기. 라벨은 회차 마감 뒤 일괄 출력한다(마감 전에는 손님이 취소할 수 있다).
// 라벨 프린터 기종이 정해지기 전이라 인쇄 화면 대신 엑셀·라벨 프로그램이 읽을 CSV를 준다.
export function RoundPackageLabelsButton({
  round,
}: {
  round: Pick<SaleRound, 'id' | 'name' | 'storeId'>;
}) {
  const { data: session } = useSession();
  const token = session?.user.accessToken;
  const [loading, setLoading] = useState(false);

  const download = async () => {
    if (!token || loading) return;
    setLoading(true);
    try {
      const rows = await apiJson<RoundPackageLabelRow[]>(
        buildPackageLabelsPath(round.storeId, round.id),
        token,
      );
      if (rows.length === 0) {
        notify({ color: 'yellow', message: '포장 라벨 문구를 넣은 주문이 아직 없어요.' });
        return;
      }
      const blob = new Blob([buildPackageLabelCsv(rows)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = packageLabelCsvFileName(round.name);
      document.body.appendChild(link);
      link.click();
      // 클릭 처리 전에 임시 주소를 지우면 일부 브라우저에서 내려받기가 실패할 수 있어 조금 뒤에 정리한다.
      window.setTimeout(() => {
        link.remove();
        URL.revokeObjectURL(url);
      }, 1000);
      notify({ message: `포장 라벨 ${rows.length}건을 내려받았어요.` });
    } catch {
      notify({ color: 'red', message: '포장 라벨을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.' });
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
      {loading ? '불러오는 중…' : '포장 라벨 CSV 내려받기'}
    </Button>
  );
}
