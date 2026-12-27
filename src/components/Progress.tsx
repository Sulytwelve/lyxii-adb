import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { M3_SHAPE_PATHS, type M3ShapeKind } from './M3Shapes';

interface LinearProgressProps {
  /** 0 to 100. Omit for indeterminate animation. */
  value?: number | null;
  ariaLabel?: string;
  /** Enables Material 3 Expressive animated wavy active track (use for active charging/transfers). */
  wavy?: boolean;
  /** Optional semantic override colors for tonal containers. */
  color?: string;
  trackColor?: string;
}

function buildWavePath(cycles = 22, wavelength = 32, amplitude = 3.2, baselineY = 7): string {
  const parts: string[] = [`M 0 ${baselineY}`];
  const half = wavelength / 2;
  for (let i = 0; i < cycles; i += 1) {
    const xStart = i * wavelength;
    const xMid = xStart + half;
    const xEnd = xStart + wavelength;
    parts.push(
      `Q ${(xStart + half / 2).toFixed(1)} ${(baselineY - amplitude).toFixed(1)}, ${xMid.toFixed(1)} ${baselineY}`,
    );
    parts.push(
      `Q ${(xMid + half / 2).toFixed(1)} ${(baselineY + amplitude).toFixed(1)}, ${xEnd.toFixed(1)} ${baselineY}`,
    );
  }
  return parts.join(' ');
}

const WAVE_PATH = buildWavePath();

export function LinearProgress({
  value,
  ariaLabel,
  wavy = false,
  color,
  trackColor,
}: LinearProgressProps) {
  const isIndeterminate = value === null || value === undefined || !Number.isFinite(value);
  const clamped = isIndeterminate ? 0 : Math.max(0, Math.min(100, value));

  const customVars: CSSProperties = {};
  if (color) {
    (customVars as Record<string, string>)['--m3-progress-color'] = color;
  }
  if (trackColor) {
    (customVars as Record<string, string>)['--m3-track-color'] = trackColor;
  }

  if (isIndeterminate) {
    return (
      <div
        className="m3-linear-progress"
        role="progressbar"
        aria-label={ariaLabel}
        style={customVars}
      >
        <div className="m3-linear-progress__indeterminate">
          <div className="m3-linear-progress__indeterminate-bar" />
        </div>
      </div>
    );
  }

  const showActive = clamped > 0.5;
  const showTrack = clamped < 99.5;

  return (
    <div
      className={`m3-linear-progress ${wavy ? 'm3-linear-progress--wavy' : ''}`}
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      style={customVars}
    >
      {showActive ? (
        wavy ? (
          <div className="m3-linear-progress__wave-wrap" style={{ width: `${clamped}%` }}>
            <svg
              className="m3-linear-progress__wave-svg"
              viewBox="0 0 640 14"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                d={WAVE_PATH}
                fill="none"
                stroke="currentColor"
                strokeWidth="4.2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        ) : (
          <div className="m3-linear-progress__active" style={{ width: `${clamped}%` }} />
        )
      ) : null}

      {showTrack ? (
        <div className="m3-linear-progress__track">
          {/* Official M3 Expressive 4px Stop Indicator dot */}
          <span className="m3-linear-progress__stop" aria-hidden="true" />
        </div>
      ) : null}
    </div>
  );
}

interface CircularGaugeProps {
  /** 0 to 100 */
  value: number;
  size?: number;
  strokeWidth?: number;
  color: string;
  trackColor: string;
  ariaLabel?: string;
  children?: ReactNode;
}

/**
 * Material 3 Expressive Circular Progress Gauge with explicit start/end track gap and rounded caps.
 */
export function CircularGauge({
  value,
  size = 112,
  strokeWidth = 10,
  color,
  trackColor,
  ariaLabel,
  children,
}: CircularGaugeProps) {
  const clamped = Math.max(0, Math.min(100, value));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const gapPx = clamped > 2 && clamped < 98 ? 10 : 0;
  const activeLen = Math.max(0, (clamped / 100) * circumference - gapPx / 2);
  const trackLen = Math.max(0, ((100 - clamped) / 100) * circumference - gapPx * 1.5);
  const trackOffset = -(activeLen + gapPx);

  return (
    <div
      style={{
        position: 'relative',
        width: `${size}px`,
        height: `${size}px`,
        flexShrink: 0,
      }}
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ transform: 'rotate(-90deg)', display: 'block' }}
        aria-hidden="true"
      >
        {trackLen > 1 ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${trackLen} ${circumference}`}
            strokeDashoffset={trackOffset}
          />
        ) : null}
        {activeLen > 1 ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${activeLen} ${circumference}`}
            style={{
              transition:
                'stroke-dasharray 450ms var(--md-sys-motion-spring-default-spatial)',
            }}
          />
        ) : null}
      </svg>
      {children ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

const LOADER_SEQUENCE: readonly M3ShapeKind[] = [
  'softBurst',
  'cookie12',
  'clover4',
  'sunny7',
  'squircle',
];

/**
 * Material 3 Expressive Contained LoadingIndicator cycling through canonical polygon shapes.
 */
export function ExpressiveLoader({ label }: { label?: string }) {
  const [shapeIdx, setShapeIdx] = useState(0);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      return;
    }
    const timer = window.setInterval(() => {
      setShapeIdx((prev) => (prev + 1) % LOADER_SEQUENCE.length);
    }, 680);
    return () => window.clearInterval(timer);
  }, []);

  const currentShape = LOADER_SEQUENCE[shapeIdx] ?? 'softBurst';

  return (
    <div className="m3-loading-indicator" role="status" aria-label={label ?? 'Loading'}>
      <svg viewBox="0 0 100 100" className="m3-loading-indicator__glyph" aria-hidden="true">
        <path d={M3_SHAPE_PATHS[currentShape]} fill="currentColor" />
      </svg>
    </div>
  );
}
