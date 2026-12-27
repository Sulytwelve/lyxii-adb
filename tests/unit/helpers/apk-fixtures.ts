import { deflateRawSync } from 'node:zlib';
import { computeCrc32 } from '../../../src/adb/archive/zip-reader';

export interface ZipFixtureEntry {
  name: string;
  data: Uint8Array;
  method?: 0 | 8 | 9;
  flags?: number;
  crcOverride?: number;
  uncompressedSizeOverride?: number;
  externalAttr?: number;
  versionMadeBy?: number;
  useZip64Extra?: boolean;
}

/**
 * Builds a standards-compliant binary ZIP (or deliberately malformed ZIP for security testing).
 */
export function buildZipBytes(
  entries: readonly ZipFixtureEntry[],
  options: { useZip64Eocd?: boolean } = {},
): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0x0800; // UTF-8
    const payload = method === 8 ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const crc = entry.crcOverride ?? computeCrc32(entry.data);
    const uncompSize = entry.uncompressedSizeOverride ?? entry.data.byteLength;
    const compSize = payload.byteLength;

    // Local file header (30 + nameLen)
    const lh = new Uint8Array(30 + nameBytes.byteLength);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(6, flags, true);
    lhv.setUint16(8, method, true);
    lhv.setUint32(14, crc, true);
    lhv.setUint32(18, compSize, true);
    lhv.setUint32(22, uncompSize, true);
    lhv.setUint16(26, nameBytes.byteLength, true);
    lhv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, payload);

    // Optional ZIP64 extra field
    let extra = new Uint8Array(0);
    let cdUncomp = uncompSize;
    let cdComp = compSize;
    let cdOffset = offset;
    if (entry.useZip64Extra) {
      extra = new Uint8Array(4 + 24);
      const exv = new DataView(extra.buffer);
      exv.setUint16(0, 0x0001, true);
      exv.setUint16(2, 24, true);
      exv.setBigUint64(4, BigInt(uncompSize), true);
      exv.setBigUint64(12, BigInt(compSize), true);
      exv.setBigUint64(20, BigInt(offset), true);
      cdUncomp = 0xffffffff;
      cdComp = 0xffffffff;
      cdOffset = 0xffffffff;
    }

    // Central directory entry (46 + nameLen + extraLen)
    const cd = new Uint8Array(46 + nameBytes.byteLength + extra.byteLength);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, entry.versionMadeBy ?? 0x0314, true); // Unix
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, flags, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, cdComp, true);
    cdv.setUint32(24, cdUncomp, true);
    cdv.setUint16(28, nameBytes.byteLength, true);
    cdv.setUint16(30, extra.byteLength, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint32(38, entry.externalAttr ?? 0, true);
    cdv.setUint32(42, cdOffset, true);
    cd.set(nameBytes, 46);
    cd.set(extra, 46 + nameBytes.byteLength);
    cdParts.push(cd);

    offset += lh.byteLength + payload.byteLength;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((s, p) => s + p.byteLength, 0);

  const tailParts: Uint8Array[] = [];
  if (options.useZip64Eocd) {
    const z64Offset = cdOffset + cdSize;
    const z64 = new Uint8Array(56);
    const z64v = new DataView(z64.buffer);
    z64v.setUint32(0, 0x06064b50, true);
    z64v.setBigUint64(4, 44n, true);
    z64v.setUint16(12, 45, true);
    z64v.setUint16(14, 45, true);
    z64v.setUint32(16, 0, true);
    z64v.setUint32(20, 0, true);
    z64v.setBigUint64(24, BigInt(entries.length), true);
    z64v.setBigUint64(32, BigInt(entries.length), true);
    z64v.setBigUint64(40, BigInt(cdSize), true);
    z64v.setBigUint64(48, BigInt(cdOffset), true);

    const loc = new Uint8Array(20);
    const locv = new DataView(loc.buffer);
    locv.setUint32(0, 0x07064b50, true);
    locv.setUint32(4, 0, true);
    locv.setBigUint64(8, BigInt(z64Offset), true);
    locv.setUint32(16, 1, true);
    tailParts.push(z64, loc);
  }

  const eocd = new Uint8Array(22);
  const eocdv = new DataView(eocd.buffer);
  eocdv.setUint32(0, 0x06054b50, true);
  eocdv.setUint16(4, 0, true);
  eocdv.setUint16(6, 0, true);
  eocdv.setUint16(8, options.useZip64Eocd ? 0xffff : entries.length, true);
  eocdv.setUint16(10, options.useZip64Eocd ? 0xffff : entries.length, true);
  eocdv.setUint32(12, options.useZip64Eocd ? 0xffffffff : cdSize, true);
  eocdv.setUint32(16, options.useZip64Eocd ? 0xffffffff : cdOffset, true);
  eocdv.setUint16(20, 0, true);
  tailParts.push(eocd);

  const allParts = [...localParts, ...cdParts, ...tailParts];
  const totalLen = allParts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of allParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

export interface AxmlFixtureOptions {
  packageName: string;
  versionCode?: number;
  versionCodeMajor?: number;
  versionName?: string;
  minSdkVersion?: number;
  targetSdkVersion?: number;
  splitName?: string;
  configForSplit?: string;
  isFeatureSplit?: boolean;
  labelLiteral?: string;
  labelResRef?: number;
  utf16?: boolean;
}

/**
 * Builds a valid Android binary XML (`AndroidManifest.xml` / ResXMLTree) buffer.
 */
export function buildBinaryManifestBytes(opts: AxmlFixtureOptions): Uint8Array {
  const strings: string[] = [];
  const resIds: number[] = [];

  const addAttrName = (name: string, resId: number): number => {
    const idx = strings.length;
    strings.push(name);
    resIds.push(resId);
    return idx;
  };
  const addStr = (s: string): number => {
    const existing = strings.indexOf(s);
    if (existing >= 0 && existing >= resIds.length) return existing;
    const idx = strings.length;
    strings.push(s);
    return idx;
  };

  // Put resource-mapped attribute names first so resourceMap aligns 1:1 with stringPool prefix
  const attrVersionCode = addAttrName('versionCode', 0x0101021b);
  const attrVersionCodeMajor = addAttrName('versionCodeMajor', 0x01010576);
  const attrVersionName = addAttrName('versionName', 0x0101021c);
  const attrMinSdk = addAttrName('minSdkVersion', 0x0101020c);
  const attrTargetSdk = addAttrName('targetSdkVersion', 0x01010270);
  const attrLabel = addAttrName('label', 0x01010001);
  const attrIsFeatureSplit = addAttrName('isFeatureSplit', 0x0101055b);

  const tagManifest = addStr('manifest');
  const tagUsesSdk = addStr('uses-sdk');
  const tagApp = addStr('application');
  const attrPackage = addStr('package');
  const attrSplit = addStr('split');
  const attrConfigForSplit = addStr('configForSplit');
  const nsAndroid = addStr('http://schemas.android.com/apk/res/android');

  const valPkg = addStr(opts.packageName);
  const valVersionName = opts.versionName !== undefined ? addStr(opts.versionName) : -1;
  const valSplit = opts.splitName !== undefined ? addStr(opts.splitName) : -1;
  const valConfigFor = opts.configForSplit !== undefined ? addStr(opts.configForSplit) : -1;
  const valLabel = opts.labelLiteral !== undefined ? addStr(opts.labelLiteral) : -1;

  // Encode String Pool
  const enc = new TextEncoder();
  const strChunks: Uint8Array[] = [];
  const strOffsets: number[] = [];
  let strCursor = 0;
  for (const s of strings) {
    strOffsets.push(strCursor);
    if (opts.utf16) {
      const buf = new Uint8Array(2 + s.length * 2 + 2);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, s.length, true);
      for (let i = 0; i < s.length; i += 1) {
        dv.setUint16(2 + i * 2, s.charCodeAt(i), true);
      }
      strChunks.push(buf);
      strCursor += buf.byteLength;
    } else {
      const raw = enc.encode(s);
      const buf = new Uint8Array(2 + raw.byteLength + 1);
      buf[0] = s.length & 0x7f;
      buf[1] = raw.byteLength & 0x7f;
      buf.set(raw, 2);
      strChunks.push(buf);
      strCursor += buf.byteLength;
    }
  }
  const padStrLen = (4 - (strCursor % 4)) % 4;
  const spHeaderSize = 28;
  const stringsStart = spHeaderSize + strings.length * 4;
  const spChunkSize = stringsStart + strCursor + padStrLen;
  const spChunk = new Uint8Array(spChunkSize);
  const spv = new DataView(spChunk.buffer);
  spv.setUint16(0, 0x0001, true);
  spv.setUint16(2, spHeaderSize, true);
  spv.setUint32(4, spChunkSize, true);
  spv.setUint32(8, strings.length, true);
  spv.setUint32(12, 0, true);
  spv.setUint32(16, opts.utf16 ? 0 : 0x0100, true);
  spv.setUint32(20, stringsStart, true);
  spv.setUint32(24, 0, true);
  for (let i = 0; i < strOffsets.length; i += 1) {
    spv.setUint32(spHeaderSize + i * 4, strOffsets[i]!, true);
  }
  let spWrite = stringsStart;
  for (const c of strChunks) {
    spChunk.set(c, spWrite);
    spWrite += c.byteLength;
  }

  // Resource Map chunk
  const rmChunk = new Uint8Array(8 + resIds.length * 4);
  const rmv = new DataView(rmChunk.buffer);
  rmv.setUint16(0, 0x0180, true);
  rmv.setUint16(2, 8, true);
  rmv.setUint32(4, rmChunk.byteLength, true);
  for (let i = 0; i < resIds.length; i += 1) {
    rmv.setUint32(8 + i * 4, resIds[i]!, true);
  }

  interface AttrSpec {
    ns: number;
    name: number;
    rawVal: number;
    type: number;
    data: number;
  }

  const makeStartElem = (tagIdx: number, attrs: AttrSpec[]): Uint8Array => {
    const size = 16 + 20 + attrs.length * 20;
    const buf = new Uint8Array(size);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, 0x0102, true);
    dv.setUint16(2, 16, true);
    dv.setUint32(4, size, true);
    dv.setUint32(8, 1, true);
    dv.setInt32(12, -1, true);
    dv.setInt32(16, -1, true);
    dv.setInt32(20, tagIdx, true);
    dv.setUint16(24, 20, true); // attrStart
    dv.setUint16(26, 20, true); // attrSize
    dv.setUint16(28, attrs.length, true);
    for (let i = 0; i < attrs.length; i += 1) {
      const a = attrs[i]!;
      const off = 36 + i * 20;
      dv.setInt32(off, a.ns, true);
      dv.setInt32(off + 4, a.name, true);
      dv.setInt32(off + 8, a.rawVal, true);
      dv.setUint16(off + 12, 8, true);
      dv.setUint8(off + 14, 0);
      dv.setUint8(off + 15, a.type);
      dv.setUint32(off + 16, a.data >>> 0, true);
    }
    return buf;
  };

  const makeEndElem = (tagIdx: number): Uint8Array => {
    const buf = new Uint8Array(24);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, 0x0103, true);
    dv.setUint16(2, 16, true);
    dv.setUint32(4, 24, true);
    dv.setInt32(12, -1, true);
    dv.setInt32(16, -1, true);
    dv.setInt32(20, tagIdx, true);
    return buf;
  };

  const manifestAttrs: AttrSpec[] = [
    { ns: -1, name: attrPackage, rawVal: valPkg, type: 0x03, data: valPkg },
  ];
  if (opts.versionCode !== undefined) {
    manifestAttrs.push({ ns: nsAndroid, name: attrVersionCode, rawVal: -1, type: 0x10, data: opts.versionCode });
  }
  if (opts.versionCodeMajor !== undefined) {
    manifestAttrs.push({ ns: nsAndroid, name: attrVersionCodeMajor, rawVal: -1, type: 0x10, data: opts.versionCodeMajor });
  }
  if (valVersionName >= 0) {
    manifestAttrs.push({ ns: nsAndroid, name: attrVersionName, rawVal: valVersionName, type: 0x03, data: valVersionName });
  }
  if (valSplit >= 0) {
    manifestAttrs.push({ ns: -1, name: attrSplit, rawVal: valSplit, type: 0x03, data: valSplit });
  }
  if (valConfigFor >= 0) {
    manifestAttrs.push({ ns: -1, name: attrConfigForSplit, rawVal: valConfigFor, type: 0x03, data: valConfigFor });
  }
  if (opts.isFeatureSplit) {
    manifestAttrs.push({ ns: nsAndroid, name: attrIsFeatureSplit, rawVal: -1, type: 0x12, data: 0xffffffff });
  }

  const sdkAttrs: AttrSpec[] = [];
  if (opts.minSdkVersion !== undefined) {
    sdkAttrs.push({ ns: nsAndroid, name: attrMinSdk, rawVal: -1, type: 0x10, data: opts.minSdkVersion });
  }
  if (opts.targetSdkVersion !== undefined) {
    sdkAttrs.push({ ns: nsAndroid, name: attrTargetSdk, rawVal: -1, type: 0x10, data: opts.targetSdkVersion });
  }

  const appAttrs: AttrSpec[] = [];
  if (valLabel >= 0) {
    appAttrs.push({ ns: nsAndroid, name: attrLabel, rawVal: valLabel, type: 0x03, data: valLabel });
  } else if (opts.labelResRef !== undefined) {
    appAttrs.push({ ns: nsAndroid, name: attrLabel, rawVal: -1, type: 0x01, data: opts.labelResRef });
  }

  const chunks: Uint8Array[] = [
    spChunk,
    rmChunk,
    makeStartElem(tagManifest, manifestAttrs),
    ...(sdkAttrs.length > 0 ? [makeStartElem(tagUsesSdk, sdkAttrs), makeEndElem(tagUsesSdk)] : []),
    ...(appAttrs.length > 0 ? [makeStartElem(tagApp, appAttrs), makeEndElem(tagApp)] : []),
    makeEndElem(tagManifest),
  ];

  const totalSize = 8 + chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(totalSize);
  const rootView = new DataView(out.buffer);
  rootView.setUint16(0, 0x0003, true);
  rootView.setUint16(2, 8, true);
  rootView.setUint32(4, totalSize, true);

  let pos = 8;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

export function buildSyntheticApkBytes(
  manifestOpts: AxmlFixtureOptions,
  extraEntries: ZipFixtureEntry[] = [],
): Uint8Array {
  const manifest = buildBinaryManifestBytes(manifestOpts);
  return buildZipBytes([
    { name: 'AndroidManifest.xml', data: manifest, method: 8 },
    ...extraEntries,
  ]);
}

export function makeFile(bytes: Uint8Array, name: string, type = 'application/octet-stream'): File {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return new File([copy], name, { type });
}
