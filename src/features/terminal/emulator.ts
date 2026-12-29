import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { modifiedKey, type Modifier } from './commands';
import type { ShellSession } from '../../adb/types';

// xterm 6 generates DOM renderer styles at open and updates them on resize.
// Open off-DOM, move just those styles into constructed sheets, and keep the
// site's strict style-src policy. No device text is used as CSS.
function attachRenderer(term: Terminal, host: HTMLElement) {
  const view = document.createElement('div');
  view.className = 'shell-view';
  term.open(view);
  const styles = [...view.querySelectorAll('style')];
  const sheets = styles.map(style => {
    const sheet = new CSSStyleSheet();
    style.remove();
    sheet.replaceSync(style.textContent);
    return sheet;
  });
  const observer = new MutationObserver(records => {
    for (const { target } of records) {
      const index = styles.indexOf(target as HTMLStyleElement);
      if (index >= 0) sheets[index]?.replaceSync(styles[index]!.textContent);
    }
  });
  for (const style of styles) observer.observe(style, { childList: true });
  document.adoptedStyleSheets.push(...sheets);
  host.append(view);
  return () => {
    observer.disconnect();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => !sheets.includes(sheet));
    view.remove();
  };
}

interface TerminalOptions {
  host: HTMLElement;
  shell: ShellSession;
  signal: AbortSignal;
  onPaste: (text: string) => void;
  onResize: (cols: number, rows: number) => void;
  onError: () => void;
  onCopy: () => void;
  onModifier: (modifier: Modifier) => void;
}

export function mountTerminal({ host, shell, signal, onResize, onPaste, onError, onCopy, onModifier }: TerminalOptions) {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono Variable", Consolas, monospace',
    fontSize: 15, lineHeight: 1.22, scrollback: 2500, cursorStyle: 'block',
    cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    allowTransparency: false, allowProposedApi: false, logLevel: 'off',
    theme: {
      background: '#151823', foreground: '#e2e5f4', cursor: '#b5c0ff', cursorAccent: '#14205a',
      selectionBackground: '#414e80', black: '#53586d', red: '#ffaba7', green: '#8fdcbc',
      yellow: '#f9c798', blue: '#99aeff', magenta: '#d8b6ff', cyan: '#87d6df', white: '#e2e5f4',
    },
  });
  const addon = new FitAddon();
  term.loadAddon(addon);
  // Ignore remote title, hyperlink, notification and clipboard sequences.
  for (const id of [0, 1, 2, 8, 9, 52, 777]) term.parser.registerOscHandler(id, () => true);
  let detach: () => void;
  try {
    detach = attachRenderer(term, host);
  } catch (error) {
    term.dispose();
    throw error;
  }
  const encoder = new TextEncoder();
  const fail = () => { if (!signal.aborted) onError(); };
  let pending = 0;
  const send = (bytes: Uint8Array) => {
    if (signal.aborted) return;
    pending += bytes.length;
    if (pending > 65536) return fail();
    void shell.write(bytes).catch(fail).finally(() => { pending -= bytes.length; });
  };
  let modifier: Modifier = '';
  const setModifier = (next: Modifier) => {
    modifier = next;
    onModifier(next);
  };
  const key = (data: string) => {
    send(encoder.encode(modifiedKey(data, modifier)));
    if (modifier && !signal.aborted) setModifier('');
  };
  term.onData(key);
  term.onBinary(data => send(Uint8Array.from(data, c => c.charCodeAt(0))));
  term.attachCustomKeyEventHandler(event => {
    if (event.ctrlKey && event.key.toLowerCase() === 'c' && (event.shiftKey || term.hasSelection())) {
      if (event.type === 'keydown') { event.preventDefault(); onCopy(); }
      return false;
    }
    return true;
  });
  // Capture before xterm's own listener, including the context menu and Shift+Insert.
  host.addEventListener('paste', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    onPaste(event.clipboardData?.getData('text/plain') ?? '');
  }, { capture: true, signal });
  host.addEventListener('beforeinput', event => {
    if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') event.preventDefault();
  }, { capture: true, signal });
  host.addEventListener('drop', event => event.preventDefault(), { signal });
  let lastCols = 0, lastRows = 0;
  const fit = () => {
    if (signal.aborted || !host.clientWidth || !host.clientHeight) return;
    const fontSize = host.clientWidth < 500 ? 13 : 14;
    if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize;
    addon.fit();
    if (term.cols === lastCols && term.rows === lastRows) return;
    lastCols = term.cols;
    lastRows = term.rows;
    onResize(lastCols, lastRows);
    void shell.resize(lastRows, lastCols).catch(fail);
  };
  const observer = new ResizeObserver(fit);
  observer.observe(host);
  // A write callback means the parser has consumed this chunk. Keep one
  // chunk in flight so a streaming log cannot outpace the terminal parser.
  let release: (() => void) | undefined;
  signal.addEventListener('abort', () => {
    observer.disconnect();
    release?.();
    detach();
    term.dispose();
  }, { once: true });
  return {
    fit,
    focus: () => term.focus(),
    blur: () => term.blur(),
    insert: (text: string) => { setModifier(''); term.paste(text); },
    setModifier,
    key,
    interrupt: () => { setModifier(''); key('\x03'); },
    clear: () => term.clear(),
    copyText() {
      if (term.hasSelection()) return term.getSelection();
      const buffer = term.buffer.active;
      const lines = [];
      for (let row = 0; row < term.rows; row++) {
        lines.push(buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? '');
      }
      return lines.join('\n').trimEnd();
    },
    async pump() {
      while (!signal.aborted) {
        const bytes = await shell.read();
        if (!bytes || signal.aborted) break;
        await new Promise<void>(done => { release = done; term.write(bytes, done); });
        release = undefined;
      }
      if (!signal.aborted) return shell.exited;
    },
  };
}

export type Emulator = ReturnType<typeof mountTerminal>;
