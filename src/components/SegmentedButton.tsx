import { Icon } from './Icon';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: string;
}

interface SegmentedButtonProps<T extends string> {
  disabled?: boolean;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (next: T) => void;
  ariaLabel: string;
  tone?: 'primary' | 'tonal';
}

/**
 * Material 3 Expressive Connected Button Group:
 * 2px inner gap, pill outer corners, 8px inner seams, selected item morphs to full pill
 * with spring width expansion and tactile squircle press feedback.
 */
export function SegmentedButton<T extends string>({
  value,
  options,
  disabled,
  onChange,
  ariaLabel,
  tone = 'primary',
}: SegmentedButtonProps<T>) {
  return (
    <div
      className={`md-connected-group ${tone === 'tonal' ? 'md-connected-group--tonal' : ''}`}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            aria-label={opt.label}
            title={opt.label}
            aria-pressed={active}
            className={`md-connected-group__item ${active ? 'md-connected-group__item--active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon ? (
              <Icon name={opt.icon} size={17} filled={active} />
            ) : active ? (
              <Icon name="check" size={16} />
            ) : null}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
