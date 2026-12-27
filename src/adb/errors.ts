import { AdbDaemonWebUsbDevice } from '@yume-chan/adb-daemon-webusb';
import type { AdbErrorCode } from './types';

export class AdbAppError extends Error {
  readonly code: AdbErrorCode;
  readonly detail: string | undefined;

  constructor(
    code: AdbErrorCode,
    message: string,
    options?: { cause?: unknown; detail?: string },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'AdbAppError';
    this.code = code;
    this.detail = options?.detail;
  }
}

export function normalizeAdbError(error: unknown): AdbAppError {
  if (error instanceof AdbAppError) {
    return error;
  }

  if (error instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
    return new AdbAppError(
      'DEVICE_BUSY',
      'USB interface is currently claimed by another process.',
      { cause: error, detail: error.message },
    );
  }

  if (error instanceof DOMException) {
    const msg = error.message || error.name;
    if (error.name === 'NotFoundError') {
      return new AdbAppError('USER_CANCELLED', 'No USB device selected.', {
        cause: error,
        detail: msg,
      });
    }
    if (error.name === 'AbortError') {
      return new AdbAppError('ABORTED', 'Operation cancelled.', {
        cause: error,
        detail: msg,
      });
    }
    if (error.name === 'SecurityError') {
      return new AdbAppError('PERMISSION_DENIED', 'Browser denied USB access.', {
        cause: error,
        detail: msg,
      });
    }
    if (
      error.name === 'NetworkError' &&
      /claim|busy|in use|access denied|unable to claim/i.test(msg)
    ) {
      return new AdbAppError('DEVICE_BUSY', 'USB interface is claimed by another program.', {
        cause: error,
        detail: msg,
      });
    }
    if (
      error.name === 'NetworkError' ||
      error.name === 'InvalidStateError' ||
      /disconnect|transfer|device was disconnected/i.test(msg)
    ) {
      return new AdbAppError('DISCONNECTED', 'USB connection to device was lost.', {
        cause: error,
        detail: msg,
      });
    }
  }

  if (error instanceof Error) {
    const msg = error.message;
    if (error.name === 'AbortError') {
      return new AdbAppError('ABORTED', 'Operation cancelled.', {
        cause: error,
        detail: msg,
      });
    }
    if (/DeviceBusyError|unable to claim|interface.*claimed/i.test(msg)) {
      return new AdbAppError('DEVICE_BUSY', 'USB interface is in use by another process.', {
        cause: error,
        detail: msg,
      });
    }
    if (/ENOENT|No such file/i.test(msg)) {
      return new AdbAppError('NOT_FOUND', 'Target path was not found on the device.', {
        cause: error,
        detail: msg,
      });
    }
    if (/EACCES|EPERM|Permission denied/i.test(msg)) {
      return new AdbAppError('PERMISSION_DENIED', 'Permission denied on device.', {
        cause: error,
        detail: msg,
      });
    }
    if (/EEXIST|File exists/i.test(msg)) {
      return new AdbAppError('ALREADY_EXISTS', 'Target already exists.', {
        cause: error,
        detail: msg,
      });
    }
    if (/ENOSPC|No space left/i.test(msg)) {
      return new AdbAppError('NO_SPACE', 'Not enough storage space on device.', {
        cause: error,
        detail: msg,
      });
    }
    if (/EROFS|Read-only file system/i.test(msg)) {
      return new AdbAppError('READ_ONLY_FS', 'Target filesystem is read-only.', {
        cause: error,
        detail: msg,
      });
    }
    if (/disconnect|closed|socket.*closed|transferIn|transferOut/i.test(msg)) {
      return new AdbAppError('DISCONNECTED', 'Device disconnected during operation.', {
        cause: error,
        detail: msg,
      });
    }
    if (/auth|key|rejected/i.test(msg)) {
      return new AdbAppError('AUTH_FAILED', 'ADB authentication did not complete.', {
        cause: error,
        detail: msg,
      });
    }
    return new AdbAppError('UNKNOWN', msg || 'Unexpected ADB error.', {
      cause: error,
      detail: msg,
    });
  }

  return new AdbAppError('UNKNOWN', String(error), { cause: error });
}
