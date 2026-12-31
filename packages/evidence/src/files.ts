import { createHash } from "node:crypto";
import { constants as flags } from "node:fs";
import { link, open, opendir, realpath, stat, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { MAX_BYTES, requireId } from "./envelope.js";

export interface KeyProvider {
  // Return a fresh owned buffer. The caller clears it after use.
  get(version: number): Promise<Buffer>;
}
async function readPrivate(path: string, size: number) {
  if (!Number.isInteger(size) || size < 0 || size > MAX_BYTES) throw Error("Invalid object size");
  const file = await open(path, flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.size !== size ||
      info.nlink !== 1 ||
      (info.mode & 0o077) !== 0 ||
      info.uid !== process.getuid?.()
    )
      throw Error("Invalid private file");
    const data = Buffer.alloc(size);
    let pos = 0;
    while (pos < size) {
      const { bytesRead } = await file.read(data, pos, size - pos, null);
      if (bytesRead === 0) throw Error("Incomplete object");
      pos += bytesRead;
    }
    if ((await file.read(Buffer.alloc(1))).bytesRead !== 0) throw Error("Object changed");
    return data;
  } finally {
    await file.close();
  }
}
export class MountedKeys implements KeyProvider {
  constructor(private readonly directory: string) {}
  async fingerprint(version: number) {
    const bytes = await this.get(version);
    try {
      return createHash("sha256").update(bytes).digest("hex");
    } finally {
      bytes.fill(0);
    }
  }
  async get(version: number) {
    if (!Number.isSafeInteger(version) || version <= 0) throw Error("Invalid key version");
    const path = join(this.directory, `local.${version}.key`);
    if ((await realpath(path)) !== resolve(path)) throw Error("Invalid key path");
    return readPrivate(path, 32);
  }
}
export interface CiphertextStorage {
  publish(objectId: string, bytes: Buffer): Promise<void>;
  read(objectId: string, size: number): Promise<Buffer>;
  remove(objectId: string): Promise<void>;
  inventory(): AsyncIterable<string>;
}
export class LocalStorage implements CiphertextStorage {
  constructor(private readonly directory: string) {}
  private async root() {
    const dir = await realpath(this.directory);
    const info = await stat(dir);
    if (
      dir !== resolve(this.directory) ||
      !info.isDirectory() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o777) !== 0o700
    )
      throw Error("Insecure evidence directory");
    return dir;
  }
  private async path(id: string) {
    requireId(id);
    return join(await this.root(), id);
  }
  private async sync() {
    const dir = await open(
      await this.root(),
      flags.O_RDONLY | flags.O_DIRECTORY | flags.O_NOFOLLOW,
    );
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  }
  async publish(id: string, data: Buffer) {
    if (data.length > MAX_BYTES) throw Error("Object too large");
    const path = await this.path(id);
    const stage = `${path}.pending`;
    const file = await open(stage, "wx", 0o600);
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
    // A same-directory link refuses to overwrite an existing object.
    await link(stage, path);
    await unlink(stage);
    await this.sync();
  }
  async read(id: string, size: number) {
    return readPrivate(await this.path(id), size);
  }
  async remove(id: string) {
    const path = await this.path(id);
    try {
      await unlink(path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    await this.sync();
  }
  async *inventory() {
    const dir = await opendir(await this.root());
    for await (const file of dir) yield file.name;
  }
}
