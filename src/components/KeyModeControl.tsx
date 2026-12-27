import { useState } from 'react';
import { useI18n } from '../i18n';
import { useAdb } from '../state/adb-context';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { SegmentedButton } from './SegmentedButton';

export function KeyModeControl({ disabled = false }: { disabled?: boolean }) {
  const { keyStatus, setKeyPersistenceMode } = useAdb();
  const { t } = useI18n();
  const [confirmSave, setConfirmSave] = useState(false);
  const [saving, setSaving] = useState(false);

  async function changeMode(mode: 'persistent' | 'session') {
    setConfirmSave(false);
    setSaving(true);
    try {
      await setKeyPersistenceMode(mode);
    } finally {
      setSaving(false);
    }
  }

  return <>
    <SegmentedButton
      ariaLabel={t.connection.keySectionTitle}
      value={keyStatus.mode}
      disabled={disabled || saving}
      tone="tonal"
      onChange={mode => {
        if (mode === keyStatus.mode) return;
        if (mode === 'persistent') setConfirmSave(true);
        else void changeMode(mode);
      }}
      options={[
        { value: 'session', label: t.connection.keyModeSession, icon: 'timer' },
        { value: 'persistent', label: t.connection.keyModePersistent, icon: 'save' },
      ]}
    />
    <Dialog open={confirmSave} title={t.connection.keyModePersistent} icon="key"
      onClose={() => setConfirmSave(false)}
      footer={<>
        <Button variant="text" onClick={() => setConfirmSave(false)}>{t.common.cancel}</Button>
        <Button disabled={disabled || saving} onClick={() => void changeMode('persistent')}>
          {t.connection.keyModePersistent}
        </Button>
      </>}>
      <p>{t.connection.keyModePersistentDesc}</p>
    </Dialog>
  </>;
}
