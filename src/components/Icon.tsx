import type { CSSProperties } from 'react';

interface IconProps {
  name: string;
  size?: number;
  filled?: boolean;
  className?: string;
}

export function Icon({ name, size = 20, filled = false, className = '' }: IconProps) {
  const style: CSSProperties = { fontSize: `${size}px` };
  return (
    <span
      className={`ms-icon ${filled ? 'ms-icon--filled' : ''} ${className}`.trim()}
      style={style}
      aria-hidden="true"
    >
      {name}
    </span>
  );
}
