import type { Locale } from '../adb/types';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let val = bytes / 1024;
  let unitIndex = 0;
  while (val >= 1024 && unitIndex < units.length - 1) {
    val /= 1024;
    unitIndex += 1;
  }
  const decimals = val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[unitIndex] ?? 'TiB'}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) {
    return '0 B/s';
  }
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(seconds: number | null, locale: Locale): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return locale === 'zh-CN' ? '计算中…' : 'Estimating…';
  }
  const rounded = Math.ceil(seconds);
  if (rounded < 60) {
    return locale === 'zh-CN' ? `${rounded} 秒` : `${rounded}s`;
  }
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins < 60) {
    return locale === 'zh-CN' ? `${mins} 分 ${secs} 秒` : `${mins}m ${secs}s`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return locale === 'zh-CN' ? `${hours} 小时 ${remMins} 分` : `${hours}h ${remMins}m`;
}

const dates = new Map<Locale, Intl.DateTimeFormat>();

export function formatTimestamp(unixSeconds: number | null | undefined, locale: Locale): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return '—';
  }
  const date = new Date(unixSeconds * 1000);
  if (!Number.isFinite(date.getTime())) return '—';
  const formatter = dates.get(locale) ?? new Intl.DateTimeFormat(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  dates.set(locale, formatter);
  return formatter.format(date);
}

export function formatHexId(id: number | null): string {
  if (id === null || !Number.isFinite(id)) {
    return '—';
  }
  return `0x${id.toString(16).toUpperCase().padStart(4, '0')}`;
}
