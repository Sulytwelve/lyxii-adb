import { TELEMETRY_RULE_CATALOG } from '../../rules/telemetry-rules';
import { normalizeAdbError } from '../errors';
import type { DeviceClient, DeviceOverview, PackageInstallState, ShellResult } from '../types';
import {
  buildPackageActionArgv, checkPackageAction, readPackageVersion, verifyPackageAction,
  type PackageActionKind,
} from './packages';
import type { TelemetryMatchRecord } from './telemetry';

export interface TelemetryRequest {
  record: TelemetryMatchRecord;
  userId: number;
  action: PackageActionKind;
  versionCode?: string;
}

export type ActionIssue = 'root' | 'ownerUsers' | 'protected' | 'restricted' | 'permission' | 'connection'
  | 'versionChanged' | 'versionUnknown' | 'precheck' | 'unverified' | 'rejected' | 'unsupported';

export interface TelemetryOutcome extends TelemetryRequest {
  issue: ActionIssue | null;
  stage: 'precheck' | 'command' | 'verification';
  stateAfter: PackageInstallState | null;
  response?: ShellResult;
}

export function classifyRefusal(text: string): ActionIssue | null {
  if (/device owner.*already several users/i.test(text)) return 'ownerUsers';
  if (/only root can delete|no root permission|requires? root\b/i.test(text)) return 'root';
  if (/DELETE_FAILED_USER_RESTRICTED|USER_RESTRICTION|DISALLOW_(?:UNINSTALL_APPS|APPS_CONTROL)|DELETE_FAILED_OWNER_BLOCKED|DELETE_FAILED_DEVICE_POLICY_MANAGER/i.test(text)) return 'restricted';
  if (/protect app|protected (?:system )?(?:app|package)|ForbidUninstall|onCommand block shell/i.test(text)) return 'protected';
  if (/SecurityException|permission (?:denied|denial)|not allowed|access denied/i.test(text)) return 'permission';
  if (/unknown option|unrecognized option|unsupported option/i.test(text)) return 'unsupported';
  if (/version code mismatch|DELETE_FAILED_VERSION_DOWNGRADE/i.test(text)) return 'versionChanged';
  if (/device offline|device disconnected|transferIn|transferOut|transport closed/i.test(text)) return 'connection';
  if (/failure|error|exception|denied/i.test(text)) return 'rejected';
  return null;
}

export function actionError(err: unknown, fallback: ActionIssue): ActionIssue {
  const error = normalizeAdbError(err);
  if (['DISCONNECTED', 'SESSION_STALE', 'ABORTED', 'AUTH_FAILED', 'DEVICE_BUSY'].includes(error.code)) return 'connection';
  if (error.code === 'PERMISSION_DENIED') return 'permission';
  return classifyRefusal(error.detail ?? error.message) ?? fallback;
}

export async function runTelemetryAction(client: DeviceClient, request: TelemetryRequest): Promise<TelemetryOutcome> {
  const { record, userId, action, versionCode } = request;
  const pkg = record.rule.packageName;
  const result: TelemetryOutcome = { ...request, stage: 'precheck', stateAfter: null, issue: 'precheck' };
  try {
    if (!record.rule.supportedActions.includes(action)) return result;
    const current = await checkPackageAction(client, action, pkg, userId);
    if (current !== record.state) return result;
    if (action === 'uninstall_user') {
      result.issue = 'versionUnknown';
      const version = await readPackageVersion(client, pkg, userId);
      if (!version || !versionCode) return { ...result, issue: 'versionUnknown' };
      if (version !== versionCode) return { ...result, issue: 'versionChanged' };
    }
    const argv = buildPackageActionArgv(action, pkg, userId, versionCode);
    result.stage = 'command';
    const response = await client.exec(argv);
    result.response = response;
    result.stage = 'verification';
    const refusal = classifyRefusal(response.stdout + '\n' + response.stderr);
    result.issue = refusal ?? 'unverified';
    const check = await verifyPackageAction(client, action, pkg, userId, response, !refusal);
    result.stateAfter = check.stateAfter;
    const unexpected = response.exitCode || response.stderr.trim() ? 'rejected' : 'unverified';
    result.issue = refusal ?? (check.verifiedSuccess ? null : unexpected);
  } catch (err) {
    if (result.stage !== 'verification' || result.issue === 'unverified') {
      result.issue = actionError(err, result.stage === 'precheck' ? result.issue ?? 'precheck' : 'unverified');
    }
  }
  return result;
}

// Serialize only the fields below. Never attach shell output, an error object or transport metadata.
export function diagnosticReport(result: TelemetryOutcome, overview: DeviceOverview | null) {
  const field = (value?: string | null) =>
    value && /^[\p{L}\p{N} ._()+-]{1,72}$/u.test(value) && !/\d{14,}/.test(value) ? value : null;
  return JSON.stringify({
    catalog: TELEMETRY_RULE_CATALOG.catalogVersion,
    model: field(overview?.model),
    android: field(overview?.androidVersion),
    api: overview?.apiLevel ?? null,
    build: field(overview?.buildDisplayId),
    package: result.record.rule.packageName,
    versionCode: result.versionCode ?? null,
    action: result.action,
    profile: result.userId === 0 ? 'primary' : 'secondary',
    before: result.record.state,
    after: result.stateAfter,
    stage: result.stage,
    exitCode: result.response?.exitCode ?? null,
    outcome: result.issue ?? 'verified',
  }, null, 2);
}
