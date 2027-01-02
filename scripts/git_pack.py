"""Bounded read-only Git PACK v2/v3 decoder for the synthetic source adapter.

No Git configuration, index, hooks, refs or external bases are read. Pack
hashes are Git compatibility identifiers, never the authorization digest.
The caller independently verifies the pinned commit SHA-256 and selected
content digest before permitting evaluation.
"""
import hashlib
import struct
import zlib

MAX_PACK = 8 * 1024 * 1024
MAX_OBJECT = 1024 * 1024
MAX_EXPANDED = 16 * 1024 * 1024
MAX_OBJECTS = 64
MAX_DELTA_DEPTH = 8
KINDS = {1: "commit", 2: "tree", 3: "blob"}


def require(condition):
    if not condition:
        raise ValueError("Invalid or unsupported bounded Git pack")


def byte(data, pos):
    require(pos < len(data))
    return data[pos], pos + 1


def varint(data, pos):
    result = 0
    for shift in range(0, 28, 7):
        value, pos = byte(data, pos)
        result |= (value & 127) << shift
        if not value & 128:
            return result, pos
    raise ValueError("Oversized Git delta integer")


def header(data, pos):
    value, pos = byte(data, pos)
    kind, size, shift = (value >> 4) & 7, value & 15, 4
    while value & 128:
        require(shift < 26)
        value, pos = byte(data, pos)
        size |= (value & 127) << shift
        shift += 7
    require(size <= MAX_OBJECT and kind in (1, 2, 3, 6, 7))
    return kind, size, pos


def offset_base(data, pos, offset):
    value, pos = byte(data, pos)
    distance = value & 127
    while value & 128:
        require(distance < MAX_PACK)
        value, pos = byte(data, pos)
        distance = ((distance + 1) << 7) | (value & 127)
    require(0 < distance < offset)
    return offset - distance, pos


def inflate(data, pos, size):
    decoder = zlib.decompressobj()
    body = decoder.decompress(memoryview(data)[pos:], size + 1)
    require(decoder.eof and not decoder.unconsumed_tail and len(body) == size)
    consumed = len(data) - pos - len(decoder.unused_data)
    require(consumed > 0)
    return body, pos + consumed


def apply_delta(base, delta):
    base_size, pos = varint(delta, 0)
    expected, pos = varint(delta, pos)
    require(base_size == len(base) and expected <= MAX_OBJECT)
    result = bytearray()
    while pos < len(delta):
        opcode, pos = byte(delta, pos)
        require(opcode != 0)
        if opcode & 128:
            offset = size = 0
            for i in range(4):
                if opcode & (1 << i):
                    value, pos = byte(delta, pos)
                    offset |= value << (8 * i)
            for i in range(3):
                if opcode & (1 << (4 + i)):
                    value, pos = byte(delta, pos)
                    size |= value << (8 * i)
            size = size or 65536
            require(offset + size <= len(base) and len(result) + size <= expected)
            result.extend(memoryview(base)[offset:offset + size])
        else:
            require(pos + opcode <= len(delta) and len(result) + opcode <= expected)
            result.extend(memoryview(delta)[pos:pos + opcode])
            pos += opcode
    require(len(result) == expected)
    return bytes(result)


def git_oid(kind, body):
    raw = kind.encode("ascii") + b" " + str(len(body)).encode("ascii") + b"\0" + body
    return hashlib.sha1(raw).hexdigest()


def read_pack(pack):
    require(isinstance(pack, bytes) and 32 <= len(pack) <= MAX_PACK)
    data, checksum = pack[:-20], pack[-20:]
    require(hashlib.sha1(data).digest() == checksum)
    require(data[:4] == b"PACK")
    version, count = struct.unpack(">II", data[4:12])
    require(version in (2, 3) and 0 < count <= MAX_OBJECTS)
    offsets, objects, pos, expanded = {}, {}, 12, 0
    for _ in range(count):
        offset = pos
        kind, size, pos = header(data, pos)
        base = None
        if kind == 6:
            base_offset, pos = offset_base(data, pos, offset)
            require(base_offset in offsets)
            base = offsets[base_offset]
        elif kind == 7:
            require(pos + 20 <= len(data))
            base_oid, pos = data[pos:pos + 20].hex(), pos + 20
            # Reject thin packs and forward references: no external ODB access.
            require(base_oid in objects)
            base = objects[base_oid]
        body, pos = inflate(data, pos, size)
        expanded += len(body)
        require(expanded <= MAX_EXPANDED)
        if base:
            base_kind, base_body, prior_depth = base
            depth = prior_depth + 1
            require(depth <= MAX_DELTA_DEPTH)
            body = apply_delta(base_body, body)
            expanded += len(body)
            require(expanded <= MAX_EXPANDED)
            name = base_kind
        else:
            name, depth = KINDS[kind], 0
        oid = git_oid(name, body)
        require(oid not in objects)
        value = (name, body, depth)
        objects[oid] = value
        offsets[offset] = value
    require(pos == len(data))
    return {oid: (value[0], value[1]) for oid, value in objects.items()}
