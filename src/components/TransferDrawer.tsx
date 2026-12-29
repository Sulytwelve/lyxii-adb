import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { useTransfers } from '../state/transfer-context';
import { formatBytes, formatEta, formatSpeed } from '../utils/format';
import { Button, IconButton } from './Button';
import { Icon } from './Icon';
import { ShapeEmblem } from './M3Shapes';
import { LinearProgress } from './Progress';

export function TransferDrawer() {
  const { locale, t, fmt } = useI18n();
  const {
    tasks,
    drawerOpen,
    setDrawerOpen,
    setDrawerHovering,
    cancelTransfer,
    retryTransfer,
    clearFinished,
  } = useTransfers();

  const drawer = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.activeElement;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector(':modal, :popover-open')) {
        setDrawerOpen(false);
      }
    };
    // Only move keyboard focus when explicitly opened from a focused control.
    if (previous instanceof HTMLButtonElement && previous.matches(':focus-visible:is(.top-app-bar__mobile-transfer, .nav-rail__footer button)')) {
      drawer.current?.querySelector<HTMLButtonElement>('.transfer-drawer__header .md-icon-btn')
        ?.focus({ preventScroll: true });
    }
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      if (previous instanceof HTMLElement && document.activeElement === document.body) previous.focus({ preventScroll: true });
    };
  }, [drawerOpen, setDrawerOpen]);

  if (!drawerOpen) {
    return null;
  }

  const hasFinished = tasks.some(
    (task) =>
      task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled',
  );

  return (
    <aside
      ref={drawer}
      className="transfer-drawer"
      aria-label={t.transfers.title}
      data-testid="transfer-drawer"
      onMouseEnter={() => setDrawerHovering(true)}
      onMouseLeave={() => setDrawerHovering(false)}
    >
      <div className="transfer-drawer__header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Icon name="swap_vert" size={22} />
          <h2 className="md-title-large">{t.transfers.title}</h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {hasFinished ? (
            <Button variant="text" size="sm" onClick={clearFinished}>
              {t.transfers.clearFinished}
            </Button>
          ) : null}
          <IconButton
            icon="close"
            label={t.common.close}
            size={18}
            onClick={() => setDrawerOpen(false)}
          />
        </div>
      </div>

      <div className="transfer-drawer__list">
        {tasks.length === 0 ? (
          <div
            style={{
              padding: '32px 16px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              textAlign: 'center',
            }}
          >
            <ShapeEmblem
              shape="clover4"
              size={60}
              fill="var(--md-sys-color-surface-container-highest)"
              color="var(--md-sys-color-on-surface-variant)"
            >
              <Icon name="swap_vert" size={26} />
            </ShapeEmblem>
            <span className="md-body-small">{t.transfers.empty}</span>
          </div>
        ) : (
          tasks.map((task) => {
            const pct =
              task.totalBytes > 0
                ? Math.min(100, (task.transferredBytes / task.totalBytes) * 100)
                : task.status === 'completed'
                  ? 100
                  : null;

            const statusLabel =
              task.status === 'running'
                ? task.direction === 'upload'
                  ? t.transfers.uploading
                  : t.transfers.downloading
                : task.status === 'completed'
                  ? t.transfers.completed
                  : task.status === 'failed'
                    ? t.transfers.failed
                    : task.status === 'cancelled'
                      ? t.transfers.cancelled
                      : t.transfers.queued;

            const chipTone =
              task.status === 'completed'
                ? 'chip--success'
                : task.status === 'failed'
                  ? 'chip--error'
                  : task.status === 'running'
                    ? 'chip--primary'
                    : 'chip--neutral';

            return (
              <div key={task.id} className="transfer-item">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <Icon
                      name={task.direction === 'upload' ? 'upload' : 'download'}
                      size={18}
                    />
                    <span
                      className="md-title-small"
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={task.label}
                    >
                      {task.label}
                    </span>
                  </div>
                  <span className={`chip chip--pill ${chipTone}`}>{statusLabel}</span>
                </div>

                <div className="md-body-small mono" style={{ wordBreak: 'break-all' }}>
                  {task.destination}
                </div>

                {task.status === 'running' ? (
                  <LinearProgress value={pct} wavy ariaLabel={task.label} />
                ) : null}

                <div
                  className="md-body-small tabular"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: '6px',
                  }}
                >
                  <span>
                    {fmt(t.transfers.filesProgress, {
                      done: task.completedFiles,
                      total: task.totalFiles,
                    })}
                    {' · '}
                    {formatBytes(task.transferredBytes)} / {formatBytes(task.totalBytes)}
                  </span>
                  {task.status === 'running' ? (
                    <span>
                      {formatSpeed(task.speedBytesPerSec)} · {t.transfers.etaLabel}{' '}
                      {formatEta(task.etaSeconds, locale)}
                    </span>
                  ) : null}
                </div>

                {task.skipped ? <span className="md-body-small">{fmt(t.transfers.skipped, { count: task.skipped })}</span> : null}
                {task.errorMessage ? (
                  <div className="notice-banner notice-banner--error" style={{ padding: '10px 12px' }}>
                    <span className="md-body-small" style={{ color: 'inherit' }}>
                      {task.errorMessage}
                    </span>
                  </div>
                ) : null}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  {task.status === 'running' || task.status === 'queued' ? (
                    <Button
                      variant="outlined"
                      size="sm"
                      icon="cancel"
                      onClick={() => cancelTransfer(task.id)}
                    >
                      {t.transfers.cancelTask}
                    </Button>
                  ) : null}
                  {(task.status === 'failed' || task.status === 'cancelled') && task.canRetry ? (
                    <Button
                      variant="tonal"
                      size="sm"
                      icon="refresh"
                      onClick={() => retryTransfer(task.id)}
                    >
                      {t.transfers.retryTask}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
