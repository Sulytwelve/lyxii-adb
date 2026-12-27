import { Icon } from './Icon';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: string;
}

interface SegmentedButtonProps<T extends string> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (next: T) => void;
  ariaLabel: string;
}

export function SegmentedButton<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: SegmentedButtonProps<T>) {
  return (
    <div className="md-segmented" role="group" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            className={`md-segmented__item ${active ? 'md-segmented__item--active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon ? <Icon name={opt.icon} size={16} filled={active} /> : null}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
