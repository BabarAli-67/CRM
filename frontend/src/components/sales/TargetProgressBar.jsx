/**
 * 4-tier sales target progress bar (Target Achieved / Target Assigned).
 * 0–25% solid red · 25–50% red→yellow · 50–75% yellow→green · 75–100%+ solid green
 */
export const targetProgressFillStyle = (percent) => {
  const pct = Number(percent);
  const value = Number.isFinite(pct) ? pct : 0;
  if (value < 25) {
    return { background: '#DC2626' };
  }
  if (value < 50) {
    return {
      background: 'linear-gradient(90deg, #DC2626 0%, #EAB308 100%)',
    };
  }
  if (value < 75) {
    return {
      background: 'linear-gradient(90deg, #EAB308 0%, #84CC16 100%)',
    };
  }
  return { background: '#16A34A' };
};

export const clampProgressWidth = (percent) => {
  const pct = Number(percent);
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  return Math.min(100, pct);
};

export default function TargetProgressBar({
  percent = 0,
  showLabel = true,
  size = 'md',
  className = '',
}) {
  const width = clampProgressWidth(percent);
  const label =
    Number.isFinite(Number(percent)) && Number(percent) > 0
      ? `${Number(percent) % 1 === 0 ? Number(percent) : Number(percent).toFixed(1)}%`
      : '0%';

  const trackH = size === 'lg' ? 'h-3' : size === 'sm' ? 'h-1.5' : 'h-2.5';

  return (
    <div className={`min-w-[7rem] space-y-1 ${className}`.trim()}>
      <div
        className={`w-full overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/10 ${trackH}`}
        role="progressbar"
        aria-valuenow={Math.round(width)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Target progress ${label}`}
      >
        <div
          className={`${trackH} rounded-full transition-[width] duration-500 ease-out`}
          style={{
            width: `${width}%`,
            ...targetProgressFillStyle(percent),
          }}
        />
      </div>
      {showLabel ? (
        <p className="text-[11px] font-semibold tabular-nums text-zinc-400">
          {label}
        </p>
      ) : null}
    </div>
  );
}
