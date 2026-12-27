import { describe, expect, it } from 'vitest';
import { convertIdentifier } from '../../src/utils/id-converter';

describe('64-bit & 128-bit BigInt identifier converter', () => {
  it('converts 64-bit GSF / Android IDs between hex and decimal with zero precision loss', () => {
    // Classic 64-bit GSF ID exceeding Number.MAX_SAFE_INTEGER (2^53 - 1)
    const dec = '3849275019283746519';
    const res = convertIdentifier(dec);
    expect(res.ok).toBe(true);
    if (!res.ok || res.value.bitWidth !== 64) throw new Error('expected 64-bit');

    expect(res.value.unsignedDecimal).toBe(dec);
    expect(res.value.signedDecimal).toBe(dec);
    expect(res.value.hexLower).toBe('356b5f3c57314ed7');
    expect(res.value.hexUpper).toBe('356B5F3C57314ED7');
    expect(res.value.hexPrefixed).toBe('0x356b5f3c57314ed7');
    expect(res.value.hexColon).toBe('35:6b:5f:3c:57:31:4e:d7');

    // Roundtrip from hex back to exact decimal
    const back = convertIdentifier('356B5F3C57314ED7');
    expect(back.ok).toBe(true);
    if (!back.ok || back.value.bitWidth !== 64) throw new Error('expected 64-bit');
    expect(back.value.unsignedDecimal).toBe(dec);
  });

  it('handles 64-bit signed/unsigned two’s complement boundaries accurately', () => {
    const maxU64 = convertIdentifier('18446744073709551615');
    expect(maxU64.ok).toBe(true);
    if (!maxU64.ok || maxU64.value.bitWidth !== 64) throw new Error('expected 64-bit');
    expect(maxU64.value.hexLower).toBe('ffffffffffffffff');
    expect(maxU64.value.signedDecimal).toBe('-1');
    expect(maxU64.value.significantBits).toBe(64);

    const minI64 = convertIdentifier('-9223372036854775808');
    expect(minI64.ok).toBe(true);
    if (!minI64.ok || minI64.value.bitWidth !== 64) throw new Error('expected 64-bit');
    expect(minI64.value.hexLower).toBe('8000000000000000');
    expect(minI64.value.unsignedDecimal).toBe('9223372036854775808');
    expect(minI64.value.signedDecimal).toBe('-9223372036854775808');

    // Zero-padded Android ID with leading zeros
    const androidId = convertIdentifier('001a2b3c4d5e6f70', { inputHint: 'hex' });
    expect(androidId.ok).toBe(true);
    if (!androidId.ok || androidId.value.bitWidth !== 64) throw new Error('expected 64-bit');
    expect(androidId.value.hexLower).toBe('001a2b3c4d5e6f70');
    expect(androidId.value.significantBits).toBe(53);
  });

  it('converts 128-bit UUIDs (e.g. GAID) to dashless hex, decimal, Java msb/lsb, and RFC metadata', () => {
    const uuid = '38400000-8cf0-11bd-b23e-10b96e4ef00d';
    const res = convertIdentifier(uuid);
    expect(res.ok).toBe(true);
    if (!res.ok || res.value.bitWidth !== 128) throw new Error('expected 128-bit');

    expect(res.value.uuidLower).toBe(uuid);
    expect(res.value.hex32Lower).toBe('384000008cf011bdb23e10b96e4ef00d');
    expect(res.value.uuidVersion).toBe(1);
    expect(res.value.uuidVariant).toBe('RFC 4122 / 9562');
    expect(res.value.mostSigBitsHex).toBe('384000008cf011bd');
    expect(res.value.leastSigBitsHex).toBe('b23e10b96e4ef00d');
    expect(res.value.leastSigBitsSigned).toBe('-5603022497796657139');

    // Roundtrip from 32-char dashless hex
    const fromHex = convertIdentifier(res.value.hex32Upper);
    expect(fromHex.ok).toBe(true);
    if (!fromHex.ok || fromHex.value.bitWidth !== 128) throw new Error('expected 128-bit');
    expect(fromHex.value.uuidLower).toBe(uuid);
    expect(fromHex.value.unsignedDecimal).toBe(res.value.unsignedDecimal);
  });

  it('rejects empty, invalid, and out-of-range inputs cleanly', () => {
    expect(convertIdentifier('   ')).toEqual({ ok: false, errorCode: 'EMPTY' });
    expect(convertIdentifier('not-an-id!')).toEqual({ ok: false, errorCode: 'INVALID_FORMAT' });
    expect(convertIdentifier('18446744073709551616', { mode: '64' })).toEqual({
      ok: false,
      errorCode: 'OUT_OF_RANGE',
    });
    expect(convertIdentifier('-9223372036854775809')).toEqual({
      ok: false,
      errorCode: 'OUT_OF_RANGE',
    });
  });
});
