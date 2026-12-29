import { AdbAppError } from '../errors';
import type { DeviceClient, ShellResult } from '../types';

export function verifyInstallWrite(result: ShellResult, expectedBytes: number, name: string) {
  const output = [result.stdout, result.stderr].join('\n').trim();
  const match = /^Success(?:: streamed (\d+) bytes)?$/i.exec(output);
  if (result.exitCode || !match) {
    throw new AdbAppError('COMMAND_FAILED', output || `Failed to stream ${name}.`);
  }
  if (match[1] && Number(match[1]) !== expectedBytes) {
    throw new AdbAppError('COMMAND_FAILED', `Incomplete write of ${name}.`);
  }
}

// Once dispatched, cancellation cannot tell us whether Android installed the APK.
export async function commitInstallSession(client: DeviceClient, sessionId: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const unknown = 'Installation result unknown. Check the app on the device before retrying.';
  let result: ShellResult;
  try {
    result = await client.exec(['pm', 'install-commit', sessionId]);
  } catch (cause) {
    throw new AdbAppError('INSTALL_COMMIT_UNKNOWN', unknown, { cause });
  }
  const output = [result.stdout, result.stderr].join('\n').trim();
  if (!result.exitCode && /^Success$/i.test(output)) return output;
  if (/^(Failure\b|Error:)/im.test(output)) {
    throw new AdbAppError('COMMAND_FAILED', output, { detail: output });
  }
  throw new AdbAppError('INSTALL_COMMIT_UNKNOWN', unknown, { detail: output });
}

export async function abandonFailedSession(client: DeviceClient, sessionId: string, error: unknown) {
  if (client.isDisconnected || (error instanceof AdbAppError && error.code === 'INSTALL_COMMIT_UNKNOWN')) return;
  try {
    await client.exec(['pm', 'install-abandon', sessionId]);
  } catch {
    // Best effort only. Preserve the original failure.
  }
}
