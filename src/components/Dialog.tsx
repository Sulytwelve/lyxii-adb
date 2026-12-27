import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SnackbarHost } from './SnackbarHost';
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
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  if (!open) return null;
  return createPortal(
    <dialog
      ref={ref}
      className={`md-dialog ${wide ? 'md-dialog--wide' : ''}`}
      aria-label={title}
      onCancel={event => { event.preventDefault(); onClose?.(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) onClose?.();
      }}
    >
      <div className="md-dialog__header">
        {icon ? <Icon name={icon} size={24} /> : null}
        <h2 className="md-title-large">{title}</h2>
      </div>
      <div className="md-dialog__body">{children}</div>
      {footer && <div className="md-dialog__footer">{footer}</div>}
      <SnackbarHost />
    </dialog>,
    document.body,
  );
}
