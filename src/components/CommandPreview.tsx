import { useState } from 'react';
import { useI18n } from '../i18n';
import { Button } from './Button';

interface CommandPreviewProps {
  command: string;
  label?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
}

export function CommandPreview({
  command,
  label,
  collapsible = false,
  defaultOpen = true,
}: CommandPreviewProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);

  const [copyFailed, setCopyFailed] = useState(false);
  const handleCopy = async () => {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  if (collapsible && !open) {
    return (
      <div>
        <Button variant="text" size="sm" icon="terminal" onClick={() => setOpen(true)}>
          {t.common.showCommand}
        </Button>
      </div>
    );
  }

  return (
    <div className="cmd-preview">
      <div className="cmd-preview__header">
        <span>{label ?? t.common.commandPreview}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {collapsible ? (
            <Button variant="text" size="sm" onClick={() => setOpen(false)}>
              {t.common.hideCommand}
            </Button>
          ) : null}
          <Button
            variant="text"
            size="sm"
            icon={copied ? 'check' : 'content_copy'}
            onClick={() => void handleCopy()}
          >
            {copied ? t.common.copied : t.common.copy}
          </Button>
        </div>
      </div>
      {copyFailed && <p className="md-body-small" role="alert">{t.common.copyFailed}</p>}
      <pre className="cmd-preview__code">{command}</pre>
    </div>
  );
}
