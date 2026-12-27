import { useEffect, type ReactNode } from 'react';
import { Icon } from './Icon';

interface DialogProps {
  open: boolean;
  title: string;
  icon?: string;
  wide?: boolean;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

export function Dialog({
  open,
  title,
  icon,
  wide = false,
  onClose,
  children,
  footer,
}: DialogProps) {
  useEffect(() => {
    if (!open || !onClose) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="md-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div
        className={`md-dialog ${wide ? 'md-dialog--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="md-dialog__header">
          {icon ? <Icon name={icon} size={24} /> : null}
          <h2 className="md-title-large">{title}</h2>
        </div>
        <div className="md-dialog__body">{children}</div>
        {footer ? <div className="md-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  );
}
