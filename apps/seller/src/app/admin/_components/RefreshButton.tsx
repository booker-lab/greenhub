'use client';

import { Loader } from '@greenhub/ui/components/loader';
import type { CSSProperties } from 'react';
import { Button } from '../../../components/Button';

// loading이면 글자를 감추고 가운데에 Loader(20px, 글자색)를 두며 누를 수 없다.
export function RefreshButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return (
    <Button
      variant="plain"
      className="data-loading:cursor-not-allowed"
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      onClick={loading ? undefined : onClick}
    >
      {loading ? (
        <>
          <span className="invisible">새로고침</span>
          <Loader
            color="currentColor"
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ '--loader-size': '20px', '--loader-border': '2.5px' } as CSSProperties}
          />
        </>
      ) : (
        '새로고침'
      )}
    </Button>
  );
}
