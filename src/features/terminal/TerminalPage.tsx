import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AppSection, DeviceClient, ShellSession } from '../../adb/types';
import { Button, IconButton } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ShapeEmblem } from '../../components/M3Shapes';
import { useI18n } from '../../i18n';
import { useSnackbar } from '../../state/snackbar-context';
import { commands, inspectPaste, type Modifier } from './commands';
import type { Emulator } from './emulator';
import './terminal.css';

interface Props {
  active: boolean;
  client: DeviceClient;
  onNavigate: (section: AppSection) => void;
  onRunning: (running: boolean) => void;
}

type Phase = 'idle' | 'starting' | 'live' | 'ended' | 'failed';
type Panel = 'library' | 'paste' | 'stop' | null;

const keys = [
  ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl', 'Ctrl'], ['Alt', 'Alt'],
  ['/', '/'], ['-', '-'], ['|', '|'], ['↑', '\x1b[A'], ['↓', '\x1b[B'],
  ['←', '\x1b[D'], ['→', '\x1b[C'], ['↵', '\r'],
] as const;

function CommandList({ selected, onPick }: { selected?: string; onPick: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="shell-commands">
      {commands.map(command => (
        <button key={command.id} type="button" data-testid={'shell-cmd-' + command.id}
          aria-pressed={selected === undefined ? undefined : selected === command.text}
          onClick={() => onPick(command.text)}>
          <span className="shell-command-icon"><Icon name={command.icon} /></span>
          <span>
            <strong>{t.terminal[command.id]}</strong>
            <code>{command.text}</code>
            {'live' in command && <small>{t.terminal.stream}</small>}
          </span>
          <Icon name={selected === command.text ? 'check_circle' : 'subdirectory_arrow_left'} size={18} />
        </button>
      ))}
    </div>
  );
}

export function TerminalPage({ active, client, onNavigate, onRunning }: Props) {
  const { t } = useI18n();
  const s = t.terminal;
  const { showSnackbar } = useSnackbar();
  const [phase, setPhase] = useState<Phase>('idle');
  const [panel, setPanel] = useState<Panel>(null);
  const [draft, setDraft] = useState('');
  const [preset, setPreset] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [protocol, setProtocol] = useState<ShellSession['protocol']>('shell-v2');
  const [size, setSize] = useState('');
  const [modifier, setModifier] = useState<Modifier>('');
  const [exitCode, setExitCode] = useState<number>();
  const host = useRef<HTMLDivElement>(null);
  const lifetime = useRef<AbortController | null>(null);
  const emulator = useRef<Emulator | null>(null);
  const ownsFullscreen = useRef(false);
  const isLive = phase === 'live';
  const visible = isLive || phase === 'starting';
  const paste = inspectPaste(draft);

  const copy = async () => {
    const value = emulator.current?.copyText();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      showSnackbar(t.common.copied);
    } catch { showSnackbar(s.copyFail, 'error'); }
  };
  const copyRef = useRef(copy);
  useLayoutEffect(() => { copyRef.current = copy; });

  const closePanel = () => {
    setPanel(null);
    setDraft('');
    requestAnimationFrame(() => emulator.current?.focus());
  };
  const reviewPaste = (text: string) => {
    setDraft(text);
    emulator.current?.setModifier('');
    setPanel('paste');
  };
  const pasteClipboard = async () => {
    const session = lifetime.current;
    const text = await navigator.clipboard?.readText().catch(() => '') ?? '';
    if (session && session === lifetime.current && host.current?.clientWidth) reviewPaste(text);
  };
  const insert = (value: string) => {
    if (!value || !isLive) return;
    emulator.current?.insert(value);
    closePanel();
  };

  const exitFull = () => {
    if (ownsFullscreen.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    ownsFullscreen.current = false;
    setExpanded(false);
  };
  const toggleFull = async () => {
    if (expanded) return exitFull();
    setExpanded(true);
    // Keep portaled dialogs inside the fullscreen element. CSS also supports
    // environments where the browser does not grant native fullscreen.
    if (document.fullscreenElement || !document.fullscreenEnabled) return;
    const session = lifetime.current;
    try {
      await document.documentElement.requestFullscreen();
      ownsFullscreen.current = true;
      if (session !== lifetime.current) exitFull();
    } catch { /* Keep the expanded in-app view. */ }
  };

  const finish = (controller: AbortController, next: Phase, code?: number) => {
    if (lifetime.current !== controller) return;
    lifetime.current = null;
    controller.abort();
    emulator.current = null;
    onRunning(false);
    exitFull();
    setPanel(null);
    setDraft('');
    setModifier('');
    setSize('');
    setExitCode(code);
    setPhase(next);
  };

  const start = async () => {
    if (lifetime.current || client.isDisconnected) return;
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    setPhase('starting');
    const fail = () => finish(controller, 'failed');
    const timeout = window.setTimeout(fail, 30000);
    signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    try {
      const [{ mountTerminal }] = await Promise.all([
        import('./emulator'), document.fonts.load('14px "JetBrains Mono Variable"'),
        new Promise(resolve => requestAnimationFrame(resolve)),
      ]);
      if (signal.aborted) return;
      const shell = await client.openShell(signal);
      clearTimeout(timeout);
      if (signal.aborted) { shell.close(); return; }
      if (!host.current) return fail();
      setProtocol(shell.protocol);
      const term = mountTerminal({
        shell, signal, host: host.current, onError: fail, onPaste: reviewPaste, onModifier: setModifier,
        onCopy: () => void copyRef.current(),
        onResize: (cols, rows) => setSize(`${cols} × ${rows}`),
      });
      term.fit();
      emulator.current = term;
      setPhase('live');
      onRunning(true);
      if (preset) term.insert(preset);
      setPreset('');
      const status = await term.pump();
      finish(controller, 'ended', status);
    } catch { fail(); }
  };

  useEffect(() => {
    const leave = () => {
      if (lifetime.current) finish(lifetime.current, 'ended');
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);

  useLayoutEffect(() => () => {
    const controller = lifetime.current;
    lifetime.current = null;
    controller?.abort();
    emulator.current = null;
    if (ownsFullscreen.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    if (!active || !isLive) return;
    const term = emulator.current;
    term?.fit();
    if (!matchMedia('(pointer: coarse)').matches && !document.querySelector('dialog[open]')) term?.focus();
    const changed = () => {
      if (ownsFullscreen.current && !document.fullscreenElement) exitFull();
    };
    document.addEventListener('fullscreenchange', changed);
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const adjust = () => {
      const height = viewport && viewport.scale === 1 ? viewport.height : window.innerHeight;
      root.style.setProperty('--shell-height', height + 'px');
      root.toggleAttribute('data-shell-keyboard', window.innerHeight - height > 100);
    };
    adjust();
    viewport?.addEventListener('resize', adjust);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      viewport?.removeEventListener('resize', adjust);
      root.style.removeProperty('--shell-height');
      root.removeAttribute('data-shell-keyboard');
      term?.blur();
    };
  }, [active, isLive]);

  const back = <IconButton className="shell-back" icon="arrow_back" label={t.details.backToOverview}
    data-testid="terminal-mobile-back-btn" onClick={() => onNavigate('overview')} />;

  if (!active && !visible) return null;
  return (
    <main className={`workspace-body shell-page${expanded ? ' shell-expanded' : ''}`}
      hidden={!active} data-testid="terminal-page" data-phase={phase}>
      {!visible ? (
        <div className="page-container shell-welcome">
          <div className="shell-return">
            <Button variant="text" size="sm" icon="arrow_back" data-testid="terminal-mobile-back-btn"
              onClick={() => onNavigate('overview')}>{t.details.backToOverview}</Button>
          </div>
          <section className="m3-tile m3-tile--primary shell-intro">
            <ShapeEmblem shape="cookie12" size={88} fill="var(--md-sys-color-primary)" color="var(--md-sys-color-on-primary)">
              <Icon name="terminal" size={42} />
            </ShapeEmblem>
            <div className="shell-summary">
              <h2 className="md-title-large">{s.title}</h2>
              <p>{s.intro}</p>
            </div>
            <Button icon="terminal" data-testid="terminal-start" onClick={() => void start()}>
              {phase === 'ended' ? s.startNew : phase === 'failed' ? t.common.retry : s.start}
            </Button>
          </section>
          {phase === 'failed' && <p role="alert" className="notice-banner notice-banner--error">{s.failed}</p>}
          {phase === 'ended' && <div role="status" className="shell-ended">{s.ended}{exitCode !== undefined && ` · exit ${exitCode}`}</div>}
          <div className="shell-risk"><Icon name="warning" /><span>{s.risk}</span></div>
          <div className="shell-list-title">
            <h2 className="md-title-large">{s.library}</h2><span>{s.before}</span>
          </div>
          <CommandList selected={preset} onPick={text => setPreset(old => old === text ? '' : text)} />
        </div>
      ) : (
        <div className="shell-console">
          <div className="shell-tools">
            {!expanded && back}
            <Button variant="tonal" size="sm" icon="bookmarks" disabled={!isLive}
              aria-label={s.library} data-testid="shell-library" onClick={() => setPanel('library')}>
              <span>{s.library}</span>
            </Button>
            <div className="shell-actions">
              <IconButton icon="content_copy" label={s.copy} disabled={!isLive} data-testid="shell-copy" onClick={() => { void copy(); emulator.current?.focus(); }} />
              <IconButton icon="content_paste" label={s.paste} disabled={!isLive} data-testid="shell-paste" onClick={() => void pasteClipboard()} />
              <IconButton icon="ink_eraser" label={s.clear} disabled={!isLive} data-testid="shell-clear"
                onClick={() => { emulator.current?.clear(); emulator.current?.focus(); }} />
              <IconButton icon={expanded ? 'fullscreen_exit' : 'fullscreen'} label={expanded ? s.shrink : s.expand}
                disabled={!isLive} data-testid="shell-expand" onClick={() => void toggleFull()} />
            </div>
            <IconButton className="shell-stop" icon="stop_circle" label={isLive ? s.stop : t.common.cancel}
              data-testid="shell-stop" onClick={() => isLive ? setPanel('stop') : finish(lifetime.current!, 'idle')} />
          </div>
          <div className="shell-screen">
            <div className="shell-host" ref={host} data-testid="shell-host" />
            {!isLive && <span role="status">{s.starting}</span>}
          </div>
          <div className="shell-keys" role="group" aria-label={s.shortcut}>
            {keys.map(([label, key]) => {
              const mod = key === 'Ctrl' || key === 'Alt';
              return <button key={label} type="button" disabled={!isLive}
                aria-pressed={mod ? modifier === key : undefined}
                onPointerDown={event => event.preventDefault()}
                onClick={() => {
                  if (mod) emulator.current?.setModifier(modifier === key ? '' : key);
                  else emulator.current?.key(key);
                  emulator.current?.focus();
                }}>{label}</button>;
            })}
          </div>
          <div className="shell-status">
            <span className="shell-indicator">{isLive ? s.live : s.starting}</span>
            {isLive && <code>{protocol === 'shell-v2' ? 'Shell v2' : 'Legacy'} · {size}</code>}
            <button type="button" title={s.interrupt} disabled={!isLive} data-testid="shell-interrupt"
              onPointerDown={event => event.preventDefault()}
              onClick={() => { emulator.current?.interrupt(); emulator.current?.focus(); }}>Ctrl+C</button>
          </div>
        </div>
      )}
      <Dialog open={active && panel === 'library'} title={s.library} icon="bookmarks" wide onClose={closePanel}
        footer={<Button variant="text" onClick={closePanel}>{t.common.close}</Button>}>
        <p>{s.hint}</p>
        <CommandList onPick={insert} />
      </Dialog>
      <Dialog open={active && panel === 'paste'} title={s.review} icon="content_paste" onClose={closePanel}
        footer={<>
          <Button variant="text" onClick={closePanel}>{t.common.cancel}</Button>
          {paste.kind === 'host' && paste.destination ? (
            <Button onClick={() => { closePanel(); exitFull(); onNavigate(paste.destination!); }}>{t.nav[paste.destination]}</Button>
          ) : (
            <Button data-testid="shell-insert" disabled={paste.kind !== 'input' || !paste.value}
              onClick={() => { if (paste.kind === 'input') insert(paste.value); }}>{s.insert}</Button>
          )}
        </>}>
        <textarea className="shell-draft" dir="ltr" spellCheck={false} rows={4} value={draft}
          aria-label={s.input} placeholder={s.input} onChange={e => setDraft(e.target.value)} />
        {paste.kind === 'multiple' ? <>
          <p>{s.multiple}</p>
          <div className="shell-lines">{paste.lines.map((line, i) => (
            <button key={i} onClick={() => setDraft(line)}><code>{line}</code></button>
          ))}</div>
        </> : paste.kind === 'input' ? <>
          <p>{paste.stripped ? s.stripped : s.pasteHint}</p>
          {paste.stripped && <pre className="shell-preview">{paste.value}</pre>}
        </> : <p role="alert">{s[paste.kind]}</p>}
      </Dialog>
      <Dialog open={active && panel === 'stop'} title={s.stop} icon="stop_circle" onClose={closePanel}
        footer={<>
          <Button variant="text" onClick={closePanel}>{s.keep}</Button>
          <Button variant="danger" data-testid="shell-stop-confirm"
            onClick={() => finish(lifetime.current!, 'ended')}>{s.stop}</Button>
        </>}>
        <p>{s.stopNote}</p>
      </Dialog>
    </main>
  );
}
