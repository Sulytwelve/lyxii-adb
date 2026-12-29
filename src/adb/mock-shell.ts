import type { DeviceClient, ShellSession } from './types';

// Only for the mock device. Never delegate text typed here to the host or to exec().
export function openMockShell(client: DeviceClient, signal: AbortSignal): ShellSession {
  signal.throwIfAborted();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let resolve!: (code: number) => void;
  const exited = new Promise<number>(done => { resolve = done; });
  const output = new TransformStream<Uint8Array, Uint8Array>();
  const reader = output.readable.getReader();
  const writer = output.writable.getWriter();
  let closed = false;
  let line = '';
  let cwd = '/';
  let timer: ReturnType<typeof setInterval> | undefined;
  const history: string[] = [];
  let index = 0;
  const emit = (s: string) => {
    if (!closed) void writer.write(encoder.encode(s)).catch(() => {});
  };
  const prompt = () => emit(`\x1b[36mMockShell:${cwd} $\x1b[0m `);
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    signal.removeEventListener('abort', close);
    unsubscribe();
    resolve(0);
    void writer.close().catch(() => {});
  };
  const unsubscribe = client.onDisconnect(close);
  signal.addEventListener('abort', close, { once: true });
  prompt();
  return {
    protocol: 'shell-v2',
    exited,
    close,
    async resize() {},
    async read() { return (await reader.read()).value ?? null; },
    async write(bytes) {
      if (closed) return;
      const text = decoder.decode(bytes);
      if (text === '\x1b[A' || text === '\x1b[B') {
        index = Math.min(history.length, Math.max(0, index + (text.endsWith('A') ? -1 : 1)));
        line = history[index] ?? '';
        emit('\r\x1b[2K');
        prompt();
        emit(line);
        return;
      }
      for (const ch of text) {
        if (ch === '\x03') {
          clearInterval(timer);
          timer = undefined;
          line = '';
          emit('^C\r\n');
          prompt();
        } else if (timer) continue;
        else if (ch === '\x7f') {
          if (line) { line = line.slice(0, -1); emit('\b \b'); }
        } else if (ch === '\r' || ch === '\n') {
          const command = line.trim();
          if (command) history.push(command);
          index = history.length;
          line = '';
          emit('\r\n');
          if (command === 'exit') return close();
          if (command === 'logcat' || command === 'top') {
            let tick = 0;
            timer = setInterval(() => emit(`mock stream ${++tick}\r\n`), 100);
            continue;
          }
          if (command.startsWith('cd /')) cwd = command.slice(3);
          else if (command === 'pwd') emit(cwd + '\r\n');
          else if (command.startsWith('echo ')) emit(command.slice(5) + '\r\n');
          else if (command.startsWith('getprop ')) emit(await client.getProp(command.slice(8)) + '\r\n');
          else if (command) emit('mock: ' + command + '\r\n');
          prompt();
        } else if (ch >= ' ') { line += ch; emit(ch); }
      }
    },
  };
}
