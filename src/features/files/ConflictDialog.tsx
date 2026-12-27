import { useState } from 'react';
import type { ConflictDecision } from '../../adb/services/files';
import type { ConflictAction } from '../../adb/types';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { useI18n } from '../../i18n';

export interface PendingConflict {
  fileName: string;
  targetPath: string;
  remainingCount: number;
  cancel: () => void;
  resolve: (decision: ConflictDecision) => void;
}

export function ConflictDialog({ conflict }: { conflict: PendingConflict | null }) {
  const { t } = useI18n();
  const [applyToAll, setApplyToAll] = useState(false);

  if (!conflict) {
    return null;
  }

  const choose = (action: ConflictAction) => {
    const apply = applyToAll;
    setApplyToAll(false);
    conflict.resolve({ action, applyToAll: apply });
  };

  return (
    <Dialog
      open={Boolean(conflict)}
      onClose={conflict.cancel}
      title={t.files.conflictTitle}
      icon="file_copy"
      footer={
        <>
          <Button variant="text" onClick={conflict.cancel}>{t.common.cancel}</Button>
          <Button variant="outlined" onClick={() => choose('skip')}>
            {t.files.conflictSkip}
          </Button>
          <Button variant="tonal" onClick={() => choose('keep-both')}>
            {t.files.conflictKeepBoth}
          </Button>
          <Button variant="danger" onClick={() => choose('overwrite')}>
            {t.files.conflictOverwrite}
          </Button>
        </>
      }
    >
      <p className="md-body-medium" style={{ margin: 0 }}>
        {t.files.conflictDesc}
      </p>
      <div className="cmd-preview">
        <pre className="cmd-preview__code">{conflict.targetPath}</pre>
      </div>
      {conflict.remainingCount > 1 ? (
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            cursor: 'pointer',
            fontSize: '0.875rem',
          }}
        >
          <input
            type="checkbox"
            checked={applyToAll}
            onChange={(e) => setApplyToAll(e.target.checked)}
          />
          <span>{t.files.conflictApplyAll}</span>
        </label>
      ) : null}
    </Dialog>
  );
}
