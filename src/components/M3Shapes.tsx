import type { ReactNode } from 'react';

export type M3ShapeKind = 'cookie12' | 'clover4' | 'softBurst' | 'sunny7' | 'squircle';

/**
 * Generates mathematically smooth polar-harmonic SVG paths matching the canonical
 * Material 3 Expressive geometric shape library (12-sided Cookie, 4-leaf Clover,
 * 8-petal Soft Burst, 7-sided Sunny, and Squircle).
 */
function buildPolarShapePath(
  lobes: number,
  amplitude: number,
  baseRadius = 42,
  phaseOffset = -Math.PI / 2,
  steps = 120,
): string {
  const pts: string[] = [];
  for (let i = 0; i < steps; i += 1) {
    const theta = phaseOffset + (i / steps) * Math.PI * 2;
    const r = baseRadius + amplitude * Math.cos(lobes * (theta - phaseOffset));
    const x = 50 + r * Math.cos(theta);
    const y = 50 + r * Math.sin(theta);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `${pts.join(' ')} Z`;
}

export const M3_SHAPE_PATHS: Record<M3ShapeKind, string> = {
  cookie12: buildPolarShapePath(12, 3.4, 44.5, -Math.PI / 2, 144),
  clover4: buildPolarShapePath(4, 7.2, 40.5, Math.PI / 4, 96),
  softBurst: buildPolarShapePath(8, 5.2, 42.5, -Math.PI / 2, 128),
  sunny7: buildPolarShapePath(7, 4.6, 43, -Math.PI / 2, 112),
  squircle:
    'M 50 4 C 82 4, 96 18, 96 50 C 96 82, 82 96, 50 96 C 18 96, 4 82, 4 50 C 4 18, 18 4, 50 4 Z',
};

interface ShapeEmblemProps {
  shape: M3ShapeKind;
  size: number;
  fill: string;
  color: string;
  children?: ReactNode;
  className?: string;
}

export function ShapeEmblem({
  shape,
  size,
  fill,
  color,
  children,
  className = '',
}: ShapeEmblemProps) {
  return (
    <div
      className={`shape-emblem ${className}`.trim()}
      style={{ width: `${size}px`, height: `${size}px`, color }}
    >
      <svg
        viewBox="0 0 100 100"
        className="shape-emblem__svg"
        aria-hidden="true"
        focusable="false"
      >
        <path d={M3_SHAPE_PATHS[shape]} fill={fill} />
      </svg>
      {children ? <div className="shape-emblem__content">{children}</div> : null}
    </div>
  );
}
