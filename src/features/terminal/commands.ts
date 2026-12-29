import type { AppSection } from '../../adb/types';

export const commands = [
  { id: 'version', text: 'getprop ro.build.version.release', icon: 'android' },
  { id: 'battery', text: 'dumpsys battery', icon: 'battery_full' },
  { id: 'memory', text: 'cat /proc/meminfo', icon: 'memory' },
  { id: 'storage', text: 'df -h', icon: 'storage' },
  { id: 'display', text: 'wm size', icon: 'aspect_ratio' },
  { id: 'packages', text: 'pm list packages -3', icon: 'apps' },
  { id: 'processes', text: 'top', icon: 'monitoring', live: true },
  { id: 'logs', text: 'logcat', icon: 'article', live: true },
] as const;

export type Modifier = '' | 'Ctrl' | 'Alt';

export function modifiedKey(key: string, modifier: Modifier) {
  if (modifier === 'Alt') return '\x1b' + key;
  if (modifier !== 'Ctrl') return key;
  if (/^\x1b\[[A-D]$/.test(key)) return '\x1b[1;5' + key.at(-1);
  if (key === ' ') return '\x00';
  if (/^[A-Za-z@\[\\\]\^_]$/.test(key)) return String.fromCharCode(key.charCodeAt(0) & 31);
  return key;
}

export const maxPaste = 8192;

const destinations: Readonly<Record<string, AppSection>> = {
  push: 'files', pull: 'files', install: 'apps', 'install-multiple': 'apps', uninstall: 'apps', devices: 'overview',
};

// Only a single printable line may be inserted. Never interpret pasted control
// keys, terminal escape sequences, newlines or adb host-side arguments.
export function inspectPaste(text: string) {
  if (text.length > maxPaste || /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(text)) {
    return { kind: 'invalid' } as const;
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter(s => s.trim());
  if (lines.length > 1) return { kind: 'multiple', lines } as const;
  const line = lines[0] ?? '';
  const host = /^\s*(?:\.\/|\.\\)?adb(?:\.exe)?(?: +(\S+))?(?: +(.*))?$/i.exec(line);
  if (!host) return { kind: 'input', value: line, stripped: false } as const;
  const verb = host[1]?.toLowerCase() ?? '';
  const args = host[2] ?? '';
  if (verb === 'shell' && args && !args.startsWith('-')) {
    return { kind: 'input', value: args, stripped: true } as const;
  }
  return { kind: 'host', destination: Object.hasOwn(destinations, verb) ? destinations[verb] : undefined } as const;
}
