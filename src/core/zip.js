// @ts-check

/**
 * @typedef {{ name: string, blob: Blob, lastModified: number }} ZipEntry
 */

/**
 * @typedef {{ name: Uint8Array, blob: Blob, crc: number, size: number, dosTime: number, dosDate: number, offset: number }} ZipRecord
 */

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_RECORD_SIZE = 22;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_RECORD_SIGNATURE = 0x06054b50;
const VERSION = 20;
const UTF8_FLAG = 0x0800;
const METHOD_STORE = 0;
const MAX_ENTRIES = 65535;
const MAX_ARCHIVE_SIZE = 4 * 1024 ** 3 - 1;
export const ARCHIVE_TOO_LARGE = "archiveTooLarge";
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
const EOCD_SCAN_SIZE = END_RECORD_SIZE + 0xffff;
const ZIP64_MARKER_16 = 0xffff;
const ZIP64_MARKER_32 = 0xffffffff;
const CENTRAL_METHOD_OFFSET = 10;
const CENTRAL_SIZE_OFFSET = 20;
const CENTRAL_NAME_LENGTH_OFFSET = 28;
const CENTRAL_EXTRA_LENGTH_OFFSET = 30;
const CENTRAL_COMMENT_LENGTH_OFFSET = 32;
const CENTRAL_LOCAL_OFFSET_FIELD = 42;
const LOCAL_NAME_LENGTH_OFFSET = 26;
const LOCAL_EXTRA_LENGTH_OFFSET = 28;
const END_ENTRY_COUNT_OFFSET = 10;
const END_DIRECTORY_SIZE_OFFSET = 12;
const END_DIRECTORY_OFFSET_FIELD = 16;
export const UNSUPPORTED_ZIP = "unsupportedZip";
const INVALID_ZIP = "invalidZip";

/**
 * @returns {Uint32Array}
 */
function buildCrcTable() {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
}

const CRC_TABLE = buildCrcTable();

/**
 * @param {number} crc estado parcial do CRC (antes do XOR final)
 * @param {Uint8Array} bytes
 * @returns {number}
 */
function updateCrc(crc, bytes) {
    let value = crc;
    for (let i = 0; i < bytes.length; i++) {
        value = CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8);
    }
    return value;
}

/**
 * CRC-32 lendo o blob em pedaços pelo stream, sem carregar o arquivo inteiro na memória.
 * @param {Blob} blob
 * @returns {Promise<number>}
 */
async function crc32Of(blob) {
    const reader = blob.stream().getReader();
    let crc = 0xffffffff;
    let result = await reader.read();
    while (!result.done) {
        crc = updateCrc(crc, result.value);
        result = await reader.read();
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @param {number} timestamp
 * @returns {{ dosTime: number, dosDate: number }}
 */
function toDosDateTime(timestamp) {
    const date = new Date(timestamp);
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const dosDate = (Math.max(date.getFullYear() - 1980, 0) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { dosTime, dosDate };
}

/**
 * Tamanho total do arquivo se todas as entradas couberem: cabeçalhos, dados e diretório central.
 * @param {ZipEntry[]} entries
 * @param {Uint8Array[]} names
 * @returns {number}
 */
function estimateArchiveSize(entries, names) {
    let total = END_RECORD_SIZE;
    entries.forEach((entry, index) => {
        const nameLength = names[index].length;
        total += LOCAL_HEADER_SIZE + nameLength + entry.blob.size + CENTRAL_HEADER_SIZE + nameLength;
    });
    return total;
}

/**
 * @param {ZipRecord} record
 * @returns {Uint8Array<ArrayBuffer>}
 */
function localHeader(record) {
    const bytes = new Uint8Array(LOCAL_HEADER_SIZE + record.name.length);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, LOCAL_HEADER_SIGNATURE, true);
    view.setUint16(4, VERSION, true);
    view.setUint16(6, UTF8_FLAG, true);
    view.setUint16(8, METHOD_STORE, true);
    view.setUint16(10, record.dosTime, true);
    view.setUint16(12, record.dosDate, true);
    view.setUint32(14, record.crc, true);
    view.setUint32(18, record.size, true);
    view.setUint32(22, record.size, true);
    view.setUint16(26, record.name.length, true);
    bytes.set(record.name, LOCAL_HEADER_SIZE);
    return bytes;
}

/**
 * @param {ZipRecord} record
 * @returns {Uint8Array<ArrayBuffer>}
 */
function centralHeader(record) {
    const bytes = new Uint8Array(CENTRAL_HEADER_SIZE + record.name.length);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, CENTRAL_HEADER_SIGNATURE, true);
    view.setUint16(4, VERSION, true);
    view.setUint16(6, VERSION, true);
    view.setUint16(8, UTF8_FLAG, true);
    view.setUint16(10, METHOD_STORE, true);
    view.setUint16(12, record.dosTime, true);
    view.setUint16(14, record.dosDate, true);
    view.setUint32(16, record.crc, true);
    view.setUint32(20, record.size, true);
    view.setUint32(24, record.size, true);
    view.setUint16(28, record.name.length, true);
    view.setUint32(42, record.offset, true);
    bytes.set(record.name, CENTRAL_HEADER_SIZE);
    return bytes;
}

/**
 * @param {number} entryCount
 * @param {number} directorySize
 * @param {number} directoryOffset
 * @returns {Uint8Array<ArrayBuffer>}
 */
function endRecord(entryCount, directorySize, directoryOffset) {
    const bytes = new Uint8Array(END_RECORD_SIZE);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, END_RECORD_SIGNATURE, true);
    view.setUint16(8, entryCount, true);
    view.setUint16(10, entryCount, true);
    view.setUint32(12, directorySize, true);
    view.setUint32(16, directoryOffset, true);
    return bytes;
}

/**
 * Calcula CRC e posição de cada entrada. `directoryOffset` é onde começa o diretório central.
 * @param {ZipEntry[]} entries
 * @param {Uint8Array[]} names
 * @returns {Promise<{ records: ZipRecord[], directoryOffset: number }>}
 */
async function buildRecords(entries, names) {
    /** @type {ZipRecord[]} */
    const records = [];
    let directoryOffset = 0;
    for (let index = 0; index < entries.length; index++) {
        const entry = entries[index];
        const name = names[index];
        const { dosTime, dosDate } = toDosDateTime(entry.lastModified);
        const crc = await crc32Of(entry.blob);
        records.push({ name, blob: entry.blob, crc, size: entry.blob.size, dosTime, dosDate, offset: directoryOffset });
        directoryOffset += LOCAL_HEADER_SIZE + name.length + entry.blob.size;
    }
    return { records, directoryOffset };
}

/**
 * Gera um ZIP sem compressão (método store), adequado a vídeos já comprimidos.
 * Os dados são referenciados como Blob, sem copiar os arquivos.
 * @param {ZipEntry[]} entries
 * @returns {Promise<Blob>}
 */
export async function createZip(entries) {
    const names = entries.map((entry) => ENCODER.encode(entry.name));
    if (entries.length > MAX_ENTRIES || estimateArchiveSize(entries, names) > MAX_ARCHIVE_SIZE) {
        throw new Error(ARCHIVE_TOO_LARGE);
    }
    const { records, directoryOffset } = await buildRecords(entries, names);
    /** @type {BlobPart[]} */
    const parts = [];
    for (const record of records) {
        parts.push(localHeader(record), record.blob);
    }
    let directorySize = 0;
    for (const record of records) {
        const header = centralHeader(record);
        parts.push(header);
        directorySize += header.length;
    }
    parts.push(endRecord(records.length, directorySize, directoryOffset));
    return new Blob(parts, { type: "application/zip" });
}

/**
 * @typedef {{ entryCount: number, directorySize: number, directoryOffset: number }} EndRecord
 */

/**
 * @typedef {{ name: string, size: number, localOffset: number }} DirectoryEntry
 */

/**
 * Lê o registro de fim do diretório central, procurado a partir do fim do arquivo (pula o comentário).
 * @param {Blob} blob
 * @returns {Promise<EndRecord>}
 */
async function readEndRecord(blob) {
    const tail = new DataView(await blob.slice(Math.max(0, blob.size - EOCD_SCAN_SIZE)).arrayBuffer());
    for (let position = tail.byteLength - END_RECORD_SIZE; position >= 0; position--) {
        if (tail.getUint32(position, true) === END_RECORD_SIGNATURE) {
            return parseEndRecord(tail, position);
        }
    }
    throw new Error(INVALID_ZIP);
}

/**
 * @param {DataView} view
 * @param {number} position
 * @returns {EndRecord}
 */
function parseEndRecord(view, position) {
    const entryCount = view.getUint16(position + END_ENTRY_COUNT_OFFSET, true);
    const directorySize = view.getUint32(position + END_DIRECTORY_SIZE_OFFSET, true);
    const directoryOffset = view.getUint32(position + END_DIRECTORY_OFFSET_FIELD, true);
    if (entryCount === ZIP64_MARKER_16 || directorySize === ZIP64_MARKER_32 || directoryOffset === ZIP64_MARKER_32) {
        throw new Error(UNSUPPORTED_ZIP);
    }
    return { entryCount, directorySize, directoryOffset };
}

/**
 * Lê uma entrada do diretório central; método diferente de STORE é recusado.
 * @param {DataView} view
 * @param {number} position
 * @returns {{ entry: DirectoryEntry, next: number }}
 */
function parseDirectoryEntry(view, position) {
    if (position + CENTRAL_HEADER_SIZE > view.byteLength || view.getUint32(position, true) !== CENTRAL_HEADER_SIGNATURE) {
        throw new Error(INVALID_ZIP);
    }
    if (view.getUint16(position + CENTRAL_METHOD_OFFSET, true) !== METHOD_STORE) {
        throw new Error(UNSUPPORTED_ZIP);
    }
    const size = view.getUint32(position + CENTRAL_SIZE_OFFSET, true);
    const localOffset = view.getUint32(position + CENTRAL_LOCAL_OFFSET_FIELD, true);
    if (size === ZIP64_MARKER_32 || localOffset === ZIP64_MARKER_32) {
        throw new Error(UNSUPPORTED_ZIP);
    }
    const nameLength = view.getUint16(position + CENTRAL_NAME_LENGTH_OFFSET, true);
    const nameStart = position + CENTRAL_HEADER_SIZE;
    if (nameStart + nameLength > view.byteLength) {
        throw new Error(INVALID_ZIP);
    }
    const name = DECODER.decode(new Uint8Array(view.buffer, view.byteOffset + nameStart, nameLength));
    const extraLength = view.getUint16(position + CENTRAL_EXTRA_LENGTH_OFFSET, true);
    const commentLength = view.getUint16(position + CENTRAL_COMMENT_LENGTH_OFFSET, true);
    return {
        entry: { name, size, localOffset },
        next: nameStart + nameLength + extraLength + commentLength
    };
}

/**
 * @param {Blob} blob
 * @param {EndRecord} end
 * @returns {Promise<DirectoryEntry[]>}
 */
async function readDirectory(blob, end) {
    if (end.directoryOffset + end.directorySize > blob.size) {
        throw new Error(INVALID_ZIP);
    }
    const directoryEnd = end.directoryOffset + end.directorySize;
    const view = new DataView(await blob.slice(end.directoryOffset, directoryEnd).arrayBuffer());
    /** @type {DirectoryEntry[]} */
    const entries = [];
    let position = 0;
    for (let index = 0; index < end.entryCount; index++) {
        const parsed = parseDirectoryEntry(view, position);
        entries.push(parsed.entry);
        position = parsed.next;
    }
    return entries;
}

/**
 * Posição do primeiro byte dos dados: depois do cabeçalho local, do nome e do extra local.
 * @param {Blob} blob
 * @param {DirectoryEntry} entry
 * @returns {Promise<number>}
 */
async function dataStartOf(blob, entry) {
    const header = new DataView(await blob.slice(entry.localOffset, entry.localOffset + LOCAL_HEADER_SIZE).arrayBuffer());
    if (header.byteLength < LOCAL_HEADER_SIZE || header.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE) {
        throw new Error(INVALID_ZIP);
    }
    const nameLength = header.getUint16(LOCAL_NAME_LENGTH_OFFSET, true);
    const extraLength = header.getUint16(LOCAL_EXTRA_LENGTH_OFFSET, true);
    return entry.localOffset + LOCAL_HEADER_SIZE + nameLength + extraLength;
}

/**
 * Lê um ZIP sem compressão (método store) pelo diretório central. Cada arquivo vem como um Blob fatiado
 * do original, sem carregar tudo na memória. Nomes em UTF-8.
 * Lança Error("unsupportedZip") para entradas comprimidas ou ZIP64, e Error("invalidZip") para estrutura inválida.
 * @param {Blob} blob
 * @returns {Promise<Map<string, Blob>>}
 */
export async function readZip(blob) {
    const end = await readEndRecord(blob);
    const entries = await readDirectory(blob, end);
    /** @type {Map<string, Blob>} */
    const files = new Map();
    for (const entry of entries) {
        const start = await dataStartOf(blob, entry);
        if (start + entry.size > blob.size) {
            throw new Error(INVALID_ZIP);
        }
        files.set(entry.name, blob.slice(start, start + entry.size));
    }
    return files;
}
