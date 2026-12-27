import { useEffect, useMemo, useState } from 'react';
import { GOOGLE_UNCERTIFIED_URL } from '../../adb/services/inspector';
import { Button, IconButton } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { SegmentedButton } from '../../components/SegmentedButton';
import { useI18n } from '../../i18n';
import { useSnackbar } from '../../state/snackbar-context';
import {
  convertIdentifier,
  type IdBitWidthMode,
} from '../../utils/id-converter';

export interface ConverterPresetInput {
  value: string;
  mode: '64' | '128';
  hint: 'hex' | 'decimal' | 'auto';
  nonce: number;
}

interface IdConverterCardProps {
  preset?: ConverterPresetInput | null;
}

export function IdConverterCard({ preset }: IdConverterCardProps) {
  const { t, fmt } = useI18n();
  const { showSnackbar } = useSnackbar();

  const [input, setInput] = useState('');
  const [mode, setMode] = useState<IdBitWidthMode>('auto');
  const [inputHint, setInputHint] = useState<'auto' | 'hex' | 'decimal'>('auto');

  useEffect(() => {
    if (!preset) return;
    setInput(preset.value);
    setMode('auto');
    setInputHint(preset.hint);
  }, [preset]);

  const handleInputChange = (next: string) => {
    setInput(next);
    const trimmed = next.trim();
    if (!trimmed) {
      setMode('auto');
      setInputHint('auto');
      return;
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
      setMode('auto');
      setInputHint('auto');
    } else if (inputHint === 'decimal' && (/[a-f]/i.test(trimmed) || /^0x/i.test(trimmed))) {
      setInputHint('auto');
    }
  };

  const result = useMemo(
    () => convertIdentifier(input, { mode, inputHint }),
    [input, mode, inputHint],
  );

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showSnackbar(t.common.copied);
    } catch {
      // ignore clipboard errors
    }
  };

  const rows = useMemo<Array<{ id: string; label: string; value: string }>>(() => {
    if (!result.ok) return [];
    const v = result.value;
    if (v.bitWidth === 64) {
      return [
        { id: 'u64', label: t.details.converterUnsignedDec, value: v.unsignedDecimal },
        { id: 'i64', label: t.details.converterSignedDec, value: v.signedDecimal },
        { id: 'hex_lo', label: t.details.converterHexLower, value: v.hexLower },
        { id: 'hex_up', label: t.details.converterHexUpper, value: v.hexUpper },
        { id: 'hex_0x', label: t.details.converterHexPrefixed, value: v.hexPrefixed },
        { id: 'hex_col', label: t.details.converterHexColon, value: v.hexColon },
        { id: 'bin64', label: t.details.converterBinary, value: v.binaryGrouped },
      ];
    }
    return [
      { id: 'uuid_lo', label: t.details.converterUuidLower, value: v.uuidLower },
      { id: 'uuid_up', label: t.details.converterUuidUpper, value: v.uuidUpper },
      { id: 'hex32_lo', label: t.details.converterHex32Lower, value: v.hex32Lower },
      { id: 'hex32_up', label: t.details.converterHex32Upper, value: v.hex32Upper },
      { id: 'hex32_0x', label: t.details.converterHexPrefixed, value: v.hexPrefixed },
      { id: 'u128', label: t.details.converterUnsignedDec, value: v.unsignedDecimal },
      {
        id: 'java_uuid',
        label: t.details.converterJavaMsbLsb,
        value: `msb=${v.mostSigBitsSigned}, lsb=${v.leastSigBitsSigned}`,
      },
      {
        id: 'uuid_rfc',
        label: t.details.converterUuidMeta,
        value: `v${v.uuidVersion} · ${v.uuidVariant}`,
      },
      { id: 'b64', label: t.details.converterBase64, value: v.base64 },
    ];
  }, [result, t.details]);

  return (
    <section
      className="m3-tile m3-tile--surface-high"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
      data-testid="id-converter-card"
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="calculate" size={22} filled />
            <h3 className="md-title-large">{t.details.converterTitle}</h3>
          </div>
          <p className="md-body-small" style={{ margin: 0 }}>
            {t.details.converterSubtitle}
          </p>
        </div>

        <a
          href={GOOGLE_UNCERTIFIED_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="md-btn md-btn--tonal md-btn--sm"
          style={{ textDecoration: 'none' }}
        >
          <Icon name="open_in_new" size={16} />
          <span>{t.details.googleUncertifiedLink}</span>
        </a>
      </div>

      {/* Mode & Radix Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <SegmentedButton
          ariaLabel="Bit width mode"
          value={mode}
          onChange={setMode}
          tone="primary"
          options={[
            { value: 'auto', label: t.details.converterModeAuto },
            { value: '64', label: t.details.converterMode64 },
            { value: '128', label: t.details.converterMode128 },
          ]}
        />
        <SegmentedButton
          ariaLabel="Input radix"
          value={inputHint}
          onChange={setInputHint}
          tone="tonal"
          options={[
            { value: 'auto', label: t.details.converterHintAuto },
            { value: 'hex', label: t.details.converterHintHex },
            { value: 'decimal', label: t.details.converterHintDec },
          ]}
        />
      </div>

      {/* Live Input */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label htmlFor="id-converter-input" className="md-label-medium" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t.details.converterInputLabel}
        </label>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input
            id="id-converter-input"
            type="text"
            className="md-input mono"
            style={{ flex: 1, minWidth: 0 }}
            placeholder={t.details.converterInputPlaceholder}
            value={input}
            onChange={(e) => handleInputChange(e.target.value)}
            data-testid="id-converter-input"
          />
          {input ? (
            <Button variant="surface" size="sm" icon="close" onClick={() => handleInputChange('')}>
              {t.common.clear}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Applicable IDs quick reference chips */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <span className="chip chip--neutral">GSF ID · 64-bit DEC ↔ 16-char HEX</span>
        <span className="chip chip--neutral">Android ID · 64-bit 16-char HEX ↔ DEC</span>
        <span className="chip chip--neutral">GAID / UUID · 128-bit UUID ↔ 32-char HEX</span>
      </div>

      {/* Result or Validation Message */}
      {!result.ok && result.errorCode !== 'EMPTY' ? (
        <div className="notice-banner notice-banner--error" role="alert">
          <Icon name="error" size={20} filled />
          <span>
            {result.errorCode === 'OUT_OF_RANGE'
              ? t.details.converterErrRange
              : t.details.converterErrInvalid}
          </span>
        </div>
      ) : null}

      {result.ok ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} data-testid="id-converter-output">
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="chip chip--primary mono tabular">
              {fmt(t.details.converterBitsMeta, {
                width: result.value.bitWidth,
                bits: result.value.significantBits,
                hexLen: result.value.rawHexLength,
              })}
            </span>
            <span className="chip chip--secondary mono">{result.value.detectedFormat}</span>
          </div>

          <div className="m3-group-list">
            {rows.map((row) => (
              <div key={row.id} className="m3-group-item inspector-row">
                <div className="inspector-row__main">
                  <span className="kv-row__label">{row.label}</span>
                  <span className="mono inspector-row__value" data-testid={`conv-${row.id}`}>
                    {row.value}
                  </span>
                </div>
                <IconButton
                  icon="content_copy"
                  label={`${t.common.copy} ${row.label}`}
                  onClick={() => void handleCopy(row.value)}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
