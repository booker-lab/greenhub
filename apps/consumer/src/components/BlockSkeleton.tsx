import type * as React from 'react';

// 불러오는 동안의 자리. 바탕색(::before) 위에 선 색 면(::after)을 겹치고 면만 깜빡인다.
// @greenhub/ui Skeleton(bg-muted, 12px)은 색·모서리가 달라 쓰지 않는다.
const SKELETON =
  "relative w-full overflow-hidden rounded-[4px] [transform:translateZ(0)] before:absolute before:inset-0 before:z-10 before:bg-background before:content-[''] after:absolute after:inset-0 after:z-[11] after:animate-pulse after:bg-ui-gray-3 after:content-['']";

export default function BlockSkeleton({
  height,
  className,
  style,
  ...props
}: React.ComponentProps<'div'> & { height: number }) {
  return (
    <div
      className={className ? `${SKELETON} ${className}` : SKELETON}
      style={{ height, ...style }}
      {...props}
    />
  );
}
