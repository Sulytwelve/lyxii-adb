import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon } from './Icon';

export type ButtonVariant =
  | 'filled'
  | 'tonal'
  | 'surface'
  | 'outlined'
  | 'text'
  | 'danger'
  | 'danger-tonal';

export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: string;
  children?: ReactNode;
}

export function Button({
  variant = 'filled',
  size = 'md',
  icon,
  children,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  const sizeClass = size === 'sm' ? 'md-btn--sm' : size === 'lg' ? 'md-btn--lg' : '';
  return (
    <button
      type={type}
      className={`md-btn md-btn--${variant} ${sizeClass} ${className}`.trim()}
      {...rest}
    >
      {icon ? <Icon name={icon} size={size === 'sm' ? 17 : size === 'lg' ? 21 : 19} /> : null}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  label: string;
  tonal?: boolean;
  active?: boolean;
  filledIcon?: boolean;
  size?: number;
}

export function IconButton({
  icon,
  label,
  tonal = false,
  active = false,
  filledIcon = false,
  size = 20,
  className = '',
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`md-icon-btn ${tonal ? 'md-icon-btn--tonal' : ''} ${active ? 'md-icon-btn--active' : ''} ${className}`.trim()}
      {...rest}
    >
      <Icon name={icon} size={size} filled={filledIcon || active} />
    </button>
  );
}
