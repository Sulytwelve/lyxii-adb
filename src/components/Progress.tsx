interface LinearProgressProps {
  /** 0 to 100. Omit for indeterminate animation. */
  value?: number | null;
  ariaLabel?: string;
}

export function LinearProgress({ value, ariaLabel }: LinearProgressProps) {
  const isIndeterminate = value === null || value === undefined || !Number.isFinite(value);
  const clamped = isIndeterminate ? 0 : Math.max(0, Math.min(100, value));

  return (
    <div
      className="md-progress-track"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={isIndeterminate ? undefined : Math.round(clamped)}
    >
      <div
        className={`md-progress-bar ${isIndeterminate ? 'md-progress-bar--indeterminate' : ''}`}
        style={isIndeterminate ? undefined : { width: `${clamped}%` }}
      />
    </div>
  );
}

export function ExpressiveLoader({ label }: { label?: string }) {
  return (
    <div className="md-expressive-loader" role="status" aria-label={label ?? 'Loading'}>
      <div className="md-expressive-loader__shape" />
    </div>
  );
}
