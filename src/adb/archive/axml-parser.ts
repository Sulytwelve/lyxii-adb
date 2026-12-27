import { AdbAppError } from '../errors';
import { isValidPackageName, sanitizeUntrustedText } from '../shell-escape';

const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_TYPE = 0x0003;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_END_ELEMENT_TYPE = 0x0103;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;

const STRING_POOL_UTF8_FLAG = 0x00000100;

const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_INT_BOOLEAN = 0x12;

// Immutable AOSP android.R.attr resource IDs for reliable parsing even when attribute names are stripped
const ATTR_ID_LABEL = 0x01010001;
const ATTR_ID_MIN_SDK = 0x0101020c;
const ATTR_ID_VERSION_CODE = 0x0101021b;
const ATTR_ID_VERSION_NAME = 0x0101021c;
const ATTR_ID_TARGET_SDK = 0x01010270;
const ATTR_ID_EXTRACT_NATIVE_LIBS = 0x010104ea;
const ATTR_ID_IS_SPLIT_REQUIRED = 0x0101050b;
const ATTR_ID_IS_FEATURE_SPLIT = 0x0101055b;
const ATTR_ID_VERSION_CODE_MAJOR = 0x01010576;

export interface ParsedApkManifest {
  packageName: string;
  versionCode: number | null;
  versionCodeLong: string | null;
  versionName: string | null;
  minSdkVersion: number | null;
  targetSdkVersion: number | null;
  splitName: string | null;
  configForSplit: string | null;
  isSplitRequired: boolean;
  isFeatureSplit: boolean;
  extractNativeLibs: boolean | null;
  applicationLabel: string | null;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf16Decoder = new TextDecoder('utf-16le', { fatal: false });

function parseStringPool(bytes: Uint8Array, view: DataView, chunkOffset: number, chunkSize: number): string[] {
  if (chunkSize < 28 || chunkOffset + chunkSize > bytes.byteLength) {
    throw new AdbAppError('INVALID_ARGUMENT', 'Corrupt AXML string pool chunk.');
  }

  const headerSize = view.getUint16(chunkOffset + 2, true);
  const stringCount = view.getUint32(chunkOffset + 8, true);
  const flags = view.getUint32(chunkOffset + 16, true);
  const stringsStart = view.getUint32(chunkOffset + 20, true);

  if (stringCount > 200_000) {
    throw new AdbAppError('INVALID_ARGUMENT', 'AXML string pool exceeds safety limit.');
  }
  const offsetsBase = chunkOffset + headerSize;
  const stringsBase = chunkOffset + stringsStart;
  const chunkEnd = chunkOffset + chunkSize;
  if (offsetsBase + stringCount * 4 > chunkEnd || stringsBase > chunkEnd) {
    throw new AdbAppError('INVALID_ARGUMENT', 'AXML string pool offsets out of bounds.');
  }

  const isUtf8 = (flags & STRING_POOL_UTF8_FLAG) !== 0;
  const pool: string[] = new Array<string>(stringCount);

  for (let i = 0; i < stringCount; i += 1) {
    const strOff = view.getUint32(offsetsBase + i * 4, true);
    let pos = stringsBase + strOff;
    if (pos >= chunkEnd) {
      pool[i] = '';
      continue;
    }

    if (isUtf8) {
      // First length: UTF-16 code units (1 or 2 bytes)
      const c0 = bytes[pos++]!;
      if ((c0 & 0x80) !== 0) {
        if (pos >= chunkEnd) {
          pool[i] = '';
          continue;
        }
        pos += 1;
      }
      if (pos >= chunkEnd) {
        pool[i] = '';
        continue;
      }
      // Second length: UTF-8 byte length (1 or 2 bytes)
      let byteLen = bytes[pos++]!;
      if ((byteLen & 0x80) !== 0) {
        if (pos >= chunkEnd) {
          pool[i] = '';
          continue;
        }
        byteLen = ((byteLen & 0x7f) << 8) | bytes[pos++]!;
      }
      const end = Math.min(pos + byteLen, chunkEnd);
      pool[i] = utf8Decoder.decode(bytes.subarray(pos, end));
    } else {
      if (pos + 2 > chunkEnd) {
        pool[i] = '';
        continue;
      }
      let charLen = view.getUint16(pos, true);
      pos += 2;
      if ((charLen & 0x8000) !== 0) {
        if (pos + 2 > chunkEnd) {
          pool[i] = '';
          continue;
        }
        const low = view.getUint16(pos, true);
        pos += 2;
        charLen = ((charLen & 0x7fff) << 16) | low;
      }
      const end = Math.min(pos + charLen * 2, chunkEnd);
      pool[i] = utf16Decoder.decode(bytes.subarray(pos, end));
    }
  }

  return pool;
}

/**
 * Parses Android binary `AndroidManifest.xml` (ResXMLTree) bytes with strict bounds checks.
 */
export function parseBinaryAndroidManifest(bytes: Uint8Array): ParsedApkManifest {
  if (bytes.byteLength < 8) {
    throw new AdbAppError('INVALID_ARGUMENT', 'AndroidManifest.xml is too short.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rootType = view.getUint16(0, true);
  const rootHeaderSize = view.getUint16(2, true);
  const rootSize = view.getUint32(4, true);

  if (rootType !== RES_XML_TYPE || rootHeaderSize < 8 || rootSize > bytes.byteLength) {
    throw new AdbAppError(
      'INVALID_ARGUMENT',
      'AndroidManifest.xml is not a valid Android binary XML (AXML) file.',
    );
  }

  let stringPool: string[] = [];
  let resourceMap: number[] = [];

  let packageName: string | null = null;
  let versionCode: number | null = null;
  let versionCodeMajor: number | null = null;
  let versionName: string | null = null;
  let minSdkVersion: number | null = null;
  let targetSdkVersion: number | null = null;
  let splitName: string | null = null;
  let configForSplit: string | null = null;
  let isSplitRequired = false;
  let isFeatureSplit = false;
  let extractNativeLibs: boolean | null = null;
  let applicationLabel: string | null = null;

  let cursor = rootHeaderSize;
  let depth = 0;

  while (cursor + 8 <= rootSize) {
    const chunkType = view.getUint16(cursor, true);
    const headerSize = view.getUint16(cursor + 2, true);
    const chunkSize = view.getUint32(cursor + 4, true);

    if (chunkSize < 8 || headerSize < 8 || cursor + chunkSize > rootSize) {
      throw new AdbAppError('INVALID_ARGUMENT', 'Corrupt chunk bounds in binary AndroidManifest.xml.');
    }

    if (chunkType === RES_STRING_POOL_TYPE) {
      stringPool = parseStringPool(bytes, view, cursor, chunkSize);
    } else if (chunkType === RES_XML_RESOURCE_MAP_TYPE) {
      const count = Math.floor((chunkSize - headerSize) / 4);
      resourceMap = new Array<number>(count);
      for (let i = 0; i < count; i += 1) {
        resourceMap[i] = view.getUint32(cursor + headerSize + i * 4, true);
      }
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE) {
      if (chunkSize < headerSize + 20) {
        throw new AdbAppError('INVALID_ARGUMENT', 'Truncated start element in AndroidManifest.xml.');
      }
      const extOffset = cursor + headerSize;
      const nameIdx = view.getInt32(extOffset + 4, true);
      const attrStart = view.getUint16(extOffset + 8, true);
      const attrSize = view.getUint16(extOffset + 10, true);
      const attrCount = view.getUint16(extOffset + 12, true);

      const tagName = nameIdx >= 0 && nameIdx < stringPool.length ? stringPool[nameIdx] ?? '' : '';

      if (attrSize >= 20 && attrCount <= 512) {
        const attrsBase = extOffset + attrStart;
        for (let i = 0; i < attrCount; i += 1) {
          const aOff = attrsBase + i * attrSize;
          if (aOff + 20 > cursor + chunkSize) {
            break;
          }
          const attrNameIdx = view.getInt32(aOff + 4, true);
          const rawValueIdx = view.getInt32(aOff + 8, true);
          const dataType = bytes[aOff + 15]!;
          const dataUint = view.getUint32(aOff + 16, true);
          const dataInt = view.getInt32(aOff + 16, true);

          const attrName =
            attrNameIdx >= 0 && attrNameIdx < stringPool.length ? stringPool[attrNameIdx] ?? '' : '';
          const attrResId =
            attrNameIdx >= 0 && attrNameIdx < resourceMap.length ? resourceMap[attrNameIdx] ?? 0 : 0;

          const getStr = (): string | null => {
            if (dataType === TYPE_STRING && dataUint < stringPool.length) {
              return sanitizeUntrustedText(stringPool[dataUint] ?? '');
            }
            if (rawValueIdx >= 0 && rawValueIdx < stringPool.length) {
              return sanitizeUntrustedText(stringPool[rawValueIdx] ?? '');
            }
            return null;
          };

          const getInt = (): number | null => {
            if (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX) {
              return dataInt;
            }
            const str = getStr();
            if (str && /^-?\d+$/.test(str)) {
              const parsed = Number.parseInt(str, 10);
              return Number.isSafeInteger(parsed) ? parsed : null;
            }
            return null;
          };

          const getBool = (): boolean | null => {
            if (dataType === TYPE_INT_BOOLEAN || dataType === TYPE_INT_DEC) {
              return dataUint !== 0;
            }
            const str = getStr();
            if (str === 'true') return true;
            if (str === 'false') return false;
            return null;
          };

          if (depth === 0 && tagName === 'manifest') {
            if (attrName === 'package') {
              packageName = getStr()?.trim() ?? null;
            } else if (attrResId === ATTR_ID_VERSION_CODE || attrName === 'versionCode') {
              versionCode = getInt();
            } else if (attrResId === ATTR_ID_VERSION_CODE_MAJOR || attrName === 'versionCodeMajor') {
              versionCodeMajor = getInt();
            } else if (attrResId === ATTR_ID_VERSION_NAME || attrName === 'versionName') {
              versionName = getStr();
            } else if (attrName === 'split') {
              const s = getStr()?.trim();
              splitName = s ? s : null;
            } else if (attrName === 'configForSplit') {
              const s = getStr()?.trim();
              configForSplit = s ? s : null;
            } else if (attrResId === ATTR_ID_IS_SPLIT_REQUIRED || attrName === 'isSplitRequired') {
              isSplitRequired = getBool() ?? false;
            } else if (attrResId === ATTR_ID_IS_FEATURE_SPLIT || attrName === 'isFeatureSplit') {
              isFeatureSplit = getBool() ?? false;
            }
          } else if (depth === 1 && tagName === 'uses-sdk') {
            if (attrResId === ATTR_ID_MIN_SDK || attrName === 'minSdkVersion') {
              minSdkVersion = getInt();
            } else if (attrResId === ATTR_ID_TARGET_SDK || attrName === 'targetSdkVersion') {
              targetSdkVersion = getInt();
            }
          } else if (depth === 1 && tagName === 'application') {
            if (attrResId === ATTR_ID_LABEL || attrName === 'label') {
              // Only accept literal strings; @resource references require resources.arsc
              if (dataType === TYPE_STRING && dataUint < stringPool.length) {
                const literal = sanitizeUntrustedText(stringPool[dataUint] ?? '').trim();
                if (literal) applicationLabel = literal;
              }
            } else if (attrResId === ATTR_ID_EXTRACT_NATIVE_LIBS || attrName === 'extractNativeLibs') {
              extractNativeLibs = getBool();
            }
          }
        }
      }

      depth += 1;
    } else if (chunkType === RES_XML_END_ELEMENT_TYPE) {
      depth = Math.max(0, depth - 1);
    }

    cursor += chunkSize;
  }

  if (!packageName || !isValidPackageName(packageName)) {
    throw new AdbAppError(
      'INVALID_ARGUMENT',
      'AndroidManifest.xml does not contain a valid Android package name.',
    );
  }

  let versionCodeLong: string | null = null;
  if (versionCode !== null) {
    if (versionCodeMajor !== null && versionCodeMajor > 0) {
      const combined = (BigInt(versionCodeMajor) << 32n) | BigInt(versionCode >>> 0);
      versionCodeLong = combined.toString(10);
    } else {
      versionCodeLong = String(versionCode);
    }
  }

  return {
    packageName,
    versionCode,
    versionCodeLong,
    versionName,
    minSdkVersion,
    targetSdkVersion,
    splitName,
    configForSplit,
    isSplitRequired,
    isFeatureSplit,
    extractNativeLibs,
    applicationLabel,
  };
}
