import { useI18n } from '../i18n';
import { useSnackbar } from '../state/snackbar-context';
import { IconButton } from './Button';

export function SnackbarHost() {
  const { messages, dismissSnackbar } = useSnackbar();
  const { t } = useI18n();

  if (messages.length === 0) {
    return null;
  }

  return (
    <div className="snackbar-host" role="status" aria-live="polite">
      {messages.map((msg) => (
        <div
          key={msg.id}
          className={`md-snackbar ${msg.tone === 'error' ? 'md-snackbar--error' : ''}`}
        >
          <span style={{ flex: 1 }}>{msg.text}</span>
          <IconButton
            icon="close"
            label={t.common.close}
            size={18}
            onClick={() => dismissSnackbar(msg.id)}
            style={{ color: 'inherit', width: '28px', height: '28px' }}
          />
        </div>
      ))}
    </div>
  );
}
