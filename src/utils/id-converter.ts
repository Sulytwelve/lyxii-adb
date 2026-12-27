/**
 * Exact 64-bit & 128-bit identifier converter powered strictly by native BigInt
 * (zero IEEE-754 floating-point precision loss).
 */

export type IdBitWidthMode = 'auto' | '64' | '128';

export type IdInputFormat =
  | 'uuid'
  | 'hex'
  | 'decimal_unsigned'
  | 'decimal_signed';

export interface IdConversion64 {
  bitWidth: 64;
  detectedFormat: IdInputFormat;
  significantBits: number;
  rawHexLength: number;
  unsignedDecimal: string;
  signedDecimal: string;
  hexLower: string;
  hexUpper: string;
  hexPrefixed: string;
  hexColon: string;
  binaryGrouped: string;
}

export interface IdConversion128 {
  bitWidth: 128;
  detectedFormat: IdInputFormat;
  significantBits: number;
  rawHexLength: number;
  uuidLower: string;
  uuidUpper: string;
  hex32Lower: string;
  hex32Upper: string;
  hexPrefixed: string;
  unsignedDecimal: string;
  mostSigBitsSigned: string;
  leastSigBitsSigned: string;
  mostSigBitsHex: string;
  leastSigBitsHex: string;
  uuidVersion: number;
  uuidVariant: 'RFC 4122 / 9562' | 'NCS' | 'Microsoft' | 'Reserved';
  base64: string;
}

export type IdConversionResult =
  | { ok: true; value: IdConversion64 | IdConversion128 }
  | { ok: false; errorCode: 'EMPTY' | 'INVALID_FORMAT' | 'OUT_OF_RANGE' };

const MAX_UINT64 = (1n << 64n) - 1n;
const MIN_INT64 = -(1n << 63n);
const SIGN_BIT_64 = 1n << 63n;
const MOD_64 = 1n << 64n;

const MAX_UINT128 = (1n << 128n) - 1n;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_DEC_RE = /^-\d+$/;
const UNSIGNED_DEC_RE = /^\d+$/;
const PREFIXED_HEX_RE = /^0x([0-9a-f]+)$/i;
const COLON_HEX_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2})+$/i;
const PURE_HEX_RE = /^[0-9a-f]+$/i;

function bitLength(n: bigint): number {
  if (n === 0n) return 0;
  return n.toString(2).length;
}

function toColonHex(paddedHex: string): string {
  const pairs: string[] = [];
  for (let i = 0; i < paddedHex.length; i += 2) {
    pairs.push(paddedHex.slice(i, i + 2));
  }
  return pairs.join(':');
}

function toGroupedBinary64(value: bigint): string {
  const bin = value.toString(2).padStart(64, '0');
  const groups: string[] = [];
  for (let i = 0; i < 64; i += 8) {
    groups.push(bin.slice(i, i + 8));
  }
  return groups.join(' ');
}

function formatUuid(hex32: string): string {
  return [
    hex32.slice(0, 8),
    hex32.slice(8, 12),
    hex32.slice(12, 16),
    hex32.slice(16, 20),
    hex32.slice(20, 32),
  ].join('-');
}

function encodeBase64Hex32(hex32: string): string {
  let binary = '';
  for (let i = 0; i < 32; i += 2) {
    binary += String.fromCharCode(Number.parseInt(hex32.slice(i, i + 2), 16));
  }
  return btoa(binary);
}

function parseUuidVariant(variantNibble: number): 'RFC 4122 / 9562' | 'NCS' | 'Microsoft' | 'Reserved' {
  if ((variantNibble & 0x8) === 0) return 'NCS';
  if ((variantNibble & 0xc) === 0x8) return 'RFC 4122 / 9562';
  if ((variantNibble & 0xe) === 0xc) return 'Microsoft';
  return 'Reserved';
}

function build64(unsigned: bigint, detectedFormat: IdInputFormat): IdConversion64 {
  const hexLower = unsigned.toString(16).padStart(16, '0');
  const signed = unsigned >= SIGN_BIT_64 ? unsigned - MOD_64 : unsigned;
  return {
    bitWidth: 64,
    detectedFormat,
    significantBits: bitLength(unsigned),
    rawHexLength: unsigned.toString(16).length,
    unsignedDecimal: unsigned.toString(10),
    signedDecimal: signed.toString(10),
    hexLower,
    hexUpper: hexLower.toUpperCase(),
    hexPrefixed: `0x${hexLower}`,
    hexColon: toColonHex(hexLower),
    binaryGrouped: toGroupedBinary64(unsigned),
  };
}

function build128(unsigned: bigint, detectedFormat: IdInputFormat): IdConversion128 {
  const hex32Lower = unsigned.toString(16).padStart(32, '0');
  const uuidLower = formatUuid(hex32Lower);
  const msbUnsigned = unsigned >> 64n;
  const lsbUnsigned = unsigned & MAX_UINT64;
  const msbSigned = msbUnsigned >= SIGN_BIT_64 ? msbUnsigned - MOD_64 : msbUnsigned;
  const lsbSigned = lsbUnsigned >= SIGN_BIT_64 ? lsbUnsigned - MOD_64 : lsbUnsigned;
  const uuidVersion = Number.parseInt(hex32Lower[12]!, 16);
  const variantNibble = Number.parseInt(hex32Lower[16]!, 16);

  return {
    bitWidth: 128,
    detectedFormat,
    significantBits: bitLength(unsigned),
    rawHexLength: unsigned.toString(16).length,
    uuidLower,
    uuidUpper: uuidLower.toUpperCase(),
    hex32Lower,
    hex32Upper: hex32Lower.toUpperCase(),
    hexPrefixed: `0x${hex32Lower}`,
    unsignedDecimal: unsigned.toString(10),
    mostSigBitsSigned: msbSigned.toString(10),
    leastSigBitsSigned: lsbSigned.toString(10),
    mostSigBitsHex: msbUnsigned.toString(16).padStart(16, '0'),
    leastSigBitsHex: lsbUnsigned.toString(16).padStart(16, '0'),
    uuidVersion,
    uuidVariant: parseUuidVariant(variantNibble),
    base64: encodeBase64Hex32(hex32Lower),
  };
}

/**
 * Converts a 64-bit or 128-bit identifier string across decimal, hex, binary, and UUID formats.
 * Ambiguity rule for pure digits (`0-9`):
 * - Explicit `0x` prefix or `[a-f]` letters or colon-separated bytes -> hex.
 * - Exactly 16 pure digits starting with `0` (zero-padded Android ID / GSF hex) or exact 32 pure digits -> hex when in auto/hex hint,
 *   unless caller explicitly specifies `inputHint: 'decimal'`.
 */
export function convertIdentifier(
  rawInput: string,
  options: { mode?: IdBitWidthMode; inputHint?: 'auto' | 'hex' | 'decimal' } = {},
): IdConversionResult {
  const mode = options.mode ?? 'auto';
  const inputHint = options.inputHint ?? 'auto';
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, errorCode: 'EMPTY' };
  }

  // 1. Canonical UUID (always 128-bit)
  if (UUID_RE.test(trimmed)) {
    if (mode === '64') {
      return { ok: false, errorCode: 'OUT_OF_RANGE' };
    }
    const hex32 = trimmed.replace(/-/g, '').toLowerCase();
    return { ok: true, value: build128(BigInt(`0x${hex32}`), 'uuid') };
  }

  // 2. Signed negative decimal (64-bit two's complement only)
  if (SIGNED_DEC_RE.test(trimmed)) {
    if (mode === '128' || inputHint === 'hex') {
      return { ok: false, errorCode: 'OUT_OF_RANGE' };
    }
    const signed = BigInt(trimmed);
    if (signed < MIN_INT64 || signed >= 0n) {
      return { ok: false, errorCode: 'OUT_OF_RANGE' };
    }
    const unsigned = signed + MOD_64;
    return { ok: true, value: build64(unsigned, 'decimal_signed') };
  }

  // 3. Explicit 0x hex or colon-separated hex
  const compactSpaces = trimmed.replace(/\s+/g, '');
  let explicitHex: string | null = null;
  const prefixed = compactSpaces.match(PREFIXED_HEX_RE);
  if (prefixed?.[1]) {
    explicitHex = prefixed[1].toLowerCase();
  } else if (COLON_HEX_RE.test(compactSpaces)) {
    explicitHex = compactSpaces.replace(/:/g, '').toLowerCase();
  }

  if (explicitHex !== null) {
    if (inputHint === 'decimal') {
      return { ok: false, errorCode: 'INVALID_FORMAT' };
    }
    const val = BigInt(`0x${explicitHex}`);
    const wants128 = mode === '128' || (mode === 'auto' && explicitHex.length > 16);
    if (wants128) {
      if (explicitHex.length > 32 || val > MAX_UINT128) {
        return { ok: false, errorCode: 'OUT_OF_RANGE' };
      }
      return { ok: true, value: build128(val, 'hex') };
    }
    if (explicitHex.length > 16 || val > MAX_UINT64) {
      return { ok: false, errorCode: 'OUT_OF_RANGE' };
    }
    return { ok: true, value: build64(val, 'hex') };
  }

  // 4. Pure decimal digits (unless forced to hex or clearly 32-char dashless UUID hex)
  if (UNSIGNED_DEC_RE.test(compactSpaces) && inputHint !== 'hex') {
    const looksLike32HexUuid = mode !== '64' && inputHint === 'auto' && compactSpaces.length === 32;
    if (!looksLike32HexUuid) {
      const val = BigInt(compactSpaces);
      if (mode === '64') {
        if (val > MAX_UINT64) return { ok: false, errorCode: 'OUT_OF_RANGE' };
        return { ok: true, value: build64(val, 'decimal_unsigned') };
      }
      if (mode === '128') {
        if (val > MAX_UINT128) return { ok: false, errorCode: 'OUT_OF_RANGE' };
        return { ok: true, value: build128(val, 'decimal_unsigned') };
      }
      if (val <= MAX_UINT64) {
        return { ok: true, value: build64(val, 'decimal_unsigned') };
      }
      if (val <= MAX_UINT128) {
        return { ok: true, value: build128(val, 'decimal_unsigned') };
      }
      return { ok: false, errorCode: 'OUT_OF_RANGE' };
    }
  }

  // 5. Unprefixed hex (contains a-f, or inputHint === 'hex', or 32-char hex)
  const hexCandidate = compactSpaces.replace(/-/g, '');
  if (PURE_HEX_RE.test(hexCandidate)) {
    const val = BigInt(`0x${hexCandidate}`);
    const wants128 = mode === '128' || (mode === 'auto' && hexCandidate.length > 16);
    if (wants128) {
      if (hexCandidate.length > 32 || val > MAX_UINT128) {
        return { ok: false, errorCode: 'OUT_OF_RANGE' };
      }
      return { ok: true, value: build128(val, 'hex') };
    }
    if (hexCandidate.length > 16 || val > MAX_UINT64) {
      return { ok: false, errorCode: 'OUT_OF_RANGE' };
    }
    return { ok: true, value: build64(val, 'hex') };
  }

  return { ok: false, errorCode: 'INVALID_FORMAT' };
}
