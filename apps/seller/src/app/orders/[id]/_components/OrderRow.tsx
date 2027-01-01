'use client';

export function Row({
  label,
  value,
  bold,
  highlight,
  mono,
}: {
  label: string;
  value: string;
  bold?: boolean;
  highlight?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-row flex-wrap items-start justify-between gap-x-3 gap-y-0.5">
      <p className="m-0 shrink-0 text-sm text-muted-foreground">{label}</p>
      <p
        className={`m-0 min-w-0 text-right text-sm tabular-nums [overflow-wrap:anywhere] ${
          bold || highlight ? 'text-foreground' : 'text-muted-foreground'
        } ${bold ? 'font-bold' : ''} ${mono ? 'font-mono' : ''}`}
      >
        {value}
      </p>
    </div>
  );
}
