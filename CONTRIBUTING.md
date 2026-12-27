# Contributing to Lyxii ADB

Thank you for helping improve Lyxii ADB. This project prioritizes real usability, transparent code, security, and maintainability over feature bloat.

## Development Workflow

1. Use Node.js 22+ and `pnpm`.
2. Install dependencies with `pnpm install`.
3. Keep TypeScript strict mode clean (`pnpm typecheck`).
4. Add or update unit tests in `tests/unit/` for parsers, escaping, file operations, and rules (`pnpm test`).
5. Run Playwright browser checks (`pnpm test:e2e`) and production build (`pnpm build`) before opening a PR.

## Engineering & Security Standards

- **No backend or remote runtime code**: Never introduce analytics, external CDN fonts/scripts, or remote executable rules.
- **No `dangerouslySetInnerHTML`**: Always treat device-returned strings as untrusted text.
- **Strict shell escaping**: Prefer ADB Sync protocol operations. When invoking shell utilities (`mkdir`, `mv`, `cp`, `rm`, `pm`), pass argument vectors through `buildShellCommand` (`escapePosixArg`) with `--` terminators, and validate package names and user IDs strictly.
- **No silent mock fallbacks**: Keep `MockDeviceClient` strictly gated behind `__LYXII_ENABLE_MOCK__` (`pnpm dev:mock` / tests) so production builds never bundle or fall back to mock data.
- **No real device secrets**: Never commit device serial numbers, ADB private keys, personal screenshots containing private data, or local credentials.

## Submitting Telemetry Rule Updates

Rules live in `src/rules/telemetry-rules.ts` and conform to `src/rules/schema.ts`.

To propose a new rule or update verification notes:

1. Provide the **exact** Android package name (no wildcards or heuristic guesses).
2. Include verifiable public sources (empirical report, APK analysis, or issue/discussion URL).
3. Document:
   - Vendor / brand family (or `crossVendor: true` if shipped across vendors)
   - Carrier association (if applicable)
   - Observed behavior and potential user impact
   - Verification scope (device model, ROM/Android version, whether standard ADB works or ROM protection blocks UID 2000)
   - Recovery conditions (distinguishing preinstalled APK restoration from app data loss)
4. Provide both Simplified Chinese (`zh-CN`) and English (`en`) text fields.
5. Verify `pnpm test` passes (`tests/unit/telemetry-rules.test.ts` validates schema uniqueness and package syntax).
