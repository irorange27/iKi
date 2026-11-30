/**
 * Minimal zero-dependency proto2 wire codec for Feishu/Lark WebSocket `pbbp2.Frame`.
 * Field numbers verified directly against official `lark_oapi/ws/pb/pbbp2_pb2.py`:
 *   Header: 1=key(string), 2=value(string)
 *   Frame:  1=SeqID(uint64), 2=LogID(uint64), 3=service(int32), 4=method(int32),
 *           5=headers(repeated Header), 6=payload_encoding(string),
 *           7=payload_type(string), 8=payload(bytes), 9=LogIDNew(string)
 */

export const FRAME_METHOD_CONTROL = 0;
export const FRAME_METHOD_DATA = 1;

export interface Pbbp2Header {
  readonly key: string;
  readonly value: string;
}

export interface Pbbp2Frame {
  readonly seqId: bigint;
  readonly logId: bigint;
  readonly service: number;
  readonly method: number;
  readonly headers: ReadonlyArray<Pbbp2Header>;
  readonly payloadEncoding?: string;
  readonly payloadType?: string;
  readonly payload?: Uint8Array;
  readonly logIdNew?: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const writeVarint = (out: number[], value: bigint): void => {
  let v = value < 0n ? BigInt.asUintN(64, value) : value;
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
};

const writeTag = (out: number[], fieldNumber: number, wireType: number): void => {
  writeVarint(out, BigInt((fieldNumber << 3) | wireType));
};

const writeBytesField = (out: number[], fieldNumber: number, bytes: Uint8Array): void => {
  writeTag(out, fieldNumber, 2);
  writeVarint(out, BigInt(bytes.length));
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
};

const writeStringField = (out: number[], fieldNumber: number, value: string): void => {
  writeBytesField(out, fieldNumber, textEncoder.encode(value));
};

const encodeHeader = (header: Pbbp2Header): Uint8Array => {
  const out: number[] = [];
  writeStringField(out, 1, header.key);
  writeStringField(out, 2, header.value);
  return new Uint8Array(out);
};

export const encodePbbp2Frame = (frame: Pbbp2Frame): Uint8Array => {
  const out: number[] = [];
  // Proto2 required fields (1..4) are always emitted even when zero.
  writeTag(out, 1, 0);
  writeVarint(out, frame.seqId);

  writeTag(out, 2, 0);
  writeVarint(out, frame.logId);

  writeTag(out, 3, 0);
  writeVarint(out, BigInt(frame.service));

  writeTag(out, 4, 0);
  writeVarint(out, BigInt(frame.method));

  for (const header of frame.headers) {
    writeBytesField(out, 5, encodeHeader(header));
  }

  if (frame.payloadEncoding !== undefined) {
    writeStringField(out, 6, frame.payloadEncoding);
  }
  if (frame.payloadType !== undefined) {
    writeStringField(out, 7, frame.payloadType);
  }
  if (frame.payload !== undefined) {
    writeBytesField(out, 8, frame.payload);
  }
  if (frame.logIdNew !== undefined) {
    writeStringField(out, 9, frame.logIdNew);
  }

  return new Uint8Array(out);
};

interface Cursor {
  readonly buf: Uint8Array;
  pos: number;
}

const readVarint = (c: Cursor): bigint => {
  let result = 0n;
  let shift = 0n;
  while (c.pos < c.buf.length) {
    const byte = c.buf[c.pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7n;
    if (shift > 70n) throw new Error('Malformed protobuf varint.');
  }
  throw new Error('Unexpected EOF reading protobuf varint.');
};

const readLengthDelimited = (c: Cursor): Uint8Array => {
  const len = Number(readVarint(c));
  if (len < 0 || c.pos + len > c.buf.length) {
    throw new Error('Malformed protobuf length-delimited field.');
  }
  const slice = c.buf.subarray(c.pos, c.pos + len);
  c.pos += len;
  return slice;
};

const skipField = (c: Cursor, wireType: number): void => {
  if (wireType === 0) {
    readVarint(c);
  } else if (wireType === 1) {
    c.pos += 8;
  } else if (wireType === 2) {
    readLengthDelimited(c);
  } else if (wireType === 5) {
    c.pos += 4;
  } else {
    throw new Error(`Unsupported protobuf wire type: ${wireType}`);
  }
};

const decodeHeader = (bytes: Uint8Array): Pbbp2Header => {
  const c: Cursor = { buf: bytes, pos: 0 };
  let key = '';
  let value = '';
  while (c.pos < c.buf.length) {
    const tag = Number(readVarint(c));
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x7;
    if (fieldNumber === 1 && wireType === 2) {
      key = textDecoder.decode(readLengthDelimited(c));
    } else if (fieldNumber === 2 && wireType === 2) {
      value = textDecoder.decode(readLengthDelimited(c));
    } else {
      skipField(c, wireType);
    }
  }
  return { key, value };
};

export const decodePbbp2Frame = (bytes: Uint8Array): Pbbp2Frame => {
  const c: Cursor = { buf: bytes, pos: 0 };
  let seqId = 0n;
  let logId = 0n;
  let service = 0;
  let method = 0;
  const headers: Pbbp2Header[] = [];
  let payloadEncoding: string | undefined;
  let payloadType: string | undefined;
  let payload: Uint8Array | undefined;
  let logIdNew: string | undefined;

  while (c.pos < c.buf.length) {
    const tag = Number(readVarint(c));
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNumber === 1 && wireType === 0) {
      seqId = readVarint(c);
    } else if (fieldNumber === 2 && wireType === 0) {
      logId = readVarint(c);
    } else if (fieldNumber === 3 && wireType === 0) {
      service = Number(BigInt.asIntN(32, readVarint(c)));
    } else if (fieldNumber === 4 && wireType === 0) {
      method = Number(BigInt.asIntN(32, readVarint(c)));
    } else if (fieldNumber === 5 && wireType === 2) {
      headers.push(decodeHeader(readLengthDelimited(c)));
    } else if (fieldNumber === 6 && wireType === 2) {
      payloadEncoding = textDecoder.decode(readLengthDelimited(c));
    } else if (fieldNumber === 7 && wireType === 2) {
      payloadType = textDecoder.decode(readLengthDelimited(c));
    } else if (fieldNumber === 8 && wireType === 2) {
      payload = new Uint8Array(readLengthDelimited(c));
    } else if (fieldNumber === 9 && wireType === 2) {
      logIdNew = textDecoder.decode(readLengthDelimited(c));
    } else {
      skipField(c, wireType);
    }
  }

  return {
    seqId,
    logId,
    service,
    method,
    headers,
    ...(payloadEncoding !== undefined ? { payloadEncoding } : {}),
    ...(payloadType !== undefined ? { payloadType } : {}),
    ...(payload !== undefined ? { payload } : {}),
    ...(logIdNew !== undefined ? { logIdNew } : {}),
  };
};

export const getFrameHeader = (
  headers: ReadonlyArray<Pbbp2Header>,
  key: string
): string | undefined => headers.find(h => h.key === key)?.value;
