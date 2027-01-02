import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  appendFile,
  chmod,
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BYTES } from "../packages/evidence/src/envelope.js";
import { LocalStorage, MountedKeys } from "../packages/evidence/src/files.js";

// A rejected promised-success operation is itself a behavioral failure. Keep
// infrastructure and unexpected exceptions out of the mutation kill count.
async function successful<T>(pending: Promise<T>): Promise<T> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic success");
  return result.value;
}

async function refused(pending: Promise<unknown>, message: string) {
  const [result] = await Promise.allSettled([pending]);
  expect(result).toMatchObject({ status: "rejected", reason: { message } });
}

let root: string;
let dir: string;
let storage: LocalStorage;
const bytes = Buffer.from("synthetic ciphertext");
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ucap-private-files-"));
  dir = join(root, "objects");
  await mkdir(dir, { mode: 0o700 });
  storage = new LocalStorage(dir);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("local ciphertext custody", () => {
  it("publishes a private, durable, non-overwriting object and supports idempotent removal", async () => {
    const id = randomUUID();
    await successful(storage.publish(id, bytes));
    expect(await successful(storage.read(id, bytes.length))).toEqual(bytes);
    const path = join(dir, id);
    const info = await stat(path);
    expect(info.mode & 0o777).toBe(0o600);
    expect(info.nlink).toBe(1);
    expect(await successful(Array.fromAsync(storage.inventory()))).toEqual([id]);
    await expect(storage.publish(id, Buffer.from("substituted"))).rejects.toMatchObject({
      code: "EEXIST",
    });
    expect(await successful(storage.read(id, bytes.length))).toEqual(bytes);
    expect((await successful(Array.fromAsync(storage.inventory()))).sort()).toEqual(
      [id, `${id}.pending`].sort(),
    );
    await successful(storage.remove(id));
    await successful(storage.remove(id));
    await expect(storage.read(id, bytes.length)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await successful(Array.fromAsync(storage.inventory()))).toEqual([`${id}.pending`]);
  });

  it("refuses a pending-path link without touching its target", async () => {
    const id = randomUUID();
    const target = join(root, "target");
    await writeFile(target, bytes, { mode: 0o600 });
    await symlink(target, join(dir, `${id}.pending`));
    await expect(storage.publish(id, Buffer.from("substituted"))).rejects.toMatchObject({
      code: "EEXIST",
    });
    expect(await readFile(target)).toEqual(bytes);
    await expect(storage.read(id, bytes.length)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects unsafe names and size bounds without creating any object", async () => {
    for (const id of [
      "../target",
      join(root, "target"),
      "not-a-uuid",
      randomUUID().toUpperCase(),
    ]) {
      await expect(storage.publish(id, bytes)).rejects.toThrow("Invalid identifier");
      await expect(storage.read(id, bytes.length)).rejects.toThrow("Invalid identifier");
      await expect(storage.remove(id)).rejects.toThrow("Invalid identifier");
    }
    await expect(storage.publish(randomUUID(), Buffer.alloc(MAX_BYTES + 1))).rejects.toThrow(
      "Object too large",
    );
    expect(await successful(Array.fromAsync(storage.inventory()))).toEqual([]);
    const id = randomUUID();
    await successful(storage.publish(id, Buffer.alloc(0)));
    expect(await successful(storage.read(id, 0))).toEqual(Buffer.alloc(0));
    for (const size of [-1, 0.5, NaN, MAX_BYTES + 1]) {
      await refused(storage.read(id, size), "Invalid object size");
    }
    await refused(storage.read(id, 1), "Invalid private file");
  });

  it("refuses symlink, hardlink, public mode, wrong length and non-regular object", async () => {
    const id = randomUUID();
    const path = join(dir, id);
    const target = join(root, "target");
    await writeFile(target, bytes, { mode: 0o600 });
    await symlink(target, path);
    await expect(storage.read(id, bytes.length)).rejects.toMatchObject({ code: "ELOOP" });
    await successful(storage.remove(id));
    expect(await readFile(target)).toEqual(bytes);
    await link(target, path);
    await refused(storage.read(id, bytes.length), "Invalid private file");
    await successful(storage.remove(id));
    await writeFile(path, bytes, { mode: 0o644 });
    await chmod(path, 0o644);
    await refused(storage.read(id, bytes.length), "Invalid private file");
    await chmod(path, 0o600);
    await expect(storage.read(id, bytes.length - 1)).rejects.toThrow("Invalid private file");
    await successful(storage.remove(id));
    await mkdir(path, { mode: 0o700 });
    await refused(storage.read(id, bytes.length), "Invalid private file");
    await expect(storage.remove(id)).rejects.toMatchObject({ code: "EISDIR" });
  });

  it("accepts the independently specified inclusive ciphertext size boundary", async () => {
    const id = randomUUID();
    const limit = 16_777_216;
    const value = Buffer.alloc(limit, 0x5a);
    await successful(storage.publish(id, value));
    const captured = await successful(storage.read(id, limit));
    expect(captured.length).toBe(limit);
    expect(createHash("sha256").update(captured).digest()).toEqual(
      createHash("sha256").update(value).digest(),
    );
    await successful(storage.remove(id));
  });

  it("checks both evidence root and individual file ownership", async () => {
    const id = randomUUID();
    const uid = process.getuid?.();
    expect(typeof uid).toBe("number");
    if (uid === undefined) throw Error("Expected Linux UID");
    await successful(storage.publish(id, bytes));
    const owner = vi.spyOn(process, "getuid");
    try {
      owner.mockReturnValueOnce(uid + 1);
      await refused(storage.read(id, bytes.length), "Insecure evidence directory");
      owner.mockReturnValueOnce(uid).mockReturnValueOnce(uid + 1);
      await refused(storage.read(id, bytes.length), "Invalid private file");
    } finally {
      owner.mockRestore();
    }
    expect(await successful(storage.read(id, bytes.length))).toEqual(bytes);
  });

  it("reads partial chunks and detects truncation or append after stat", async () => {
    const id = randomUUID();
    const path = join(dir, id);
    await successful(storage.publish(id, bytes));

    // Obtain the actual FileHandle prototype from the filesystem. Observe
    // offsets/lengths and induce a real short read, truncate, or append race.
    const handle = await open(path, "r");
    const prototype = Object.getPrototypeOf(handle);
    const original = handle.read;
    await handle.close();
    const reads: number[][] = [];
    let mode = "partial";
    const spy = vi.spyOn(prototype, "read").mockImplementation(async function (
      this: typeof handle,
      ...args: unknown[]
    ) {
      const [buffer, offset, length] = args;
      if (!Buffer.isBuffer(buffer)) throw Error("Expected bounded synthetic read buffer");
      reads.push([buffer.length, Number(offset ?? 0), Number(length ?? buffer.length)]);
      if (reads.length > 4) throw Error("Unexpected repeated synthetic read");
      if (reads.length === 1) {
        if (mode === "partial") args[2] = 1;
        if (mode === "truncate") await truncate(path, 0);
      }
      const observed = await Reflect.apply(original, this, args);
      if (mode === "append" && reads.length === 1) await appendFile(path, Buffer.from("x"));
      return observed;
    });
    try {
      expect(await successful(storage.read(id, bytes.length))).toEqual(bytes);
      expect(reads).toEqual([
        [bytes.length, 0, bytes.length],
        [bytes.length, 1, bytes.length - 1],
        [1, 0, 1],
      ]);
      reads.length = 0;
      mode = "truncate";
      const [short] = await Promise.allSettled([storage.read(id, bytes.length)]);
      expect(short).toMatchObject({ status: "rejected", reason: { message: "Incomplete object" } });
      expect(reads).toHaveLength(1);
      await writeFile(path, bytes);
      reads.length = 0;
      mode = "append";
      await expect(storage.read(id, bytes.length)).rejects.toThrow("Object changed");
      expect(reads).toEqual([
        [bytes.length, 0, bytes.length],
        [1, 0, 1],
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("refuses unsafe root modes, aliases and non-directory roots", async () => {
    const id = randomUUID();
    await chmod(dir, 0o755);
    await refused(storage.publish(id, bytes), "Insecure evidence directory");
    await refused(storage.read(id, bytes.length), "Insecure evidence directory");
    await refused(storage.remove(id), "Insecure evidence directory");
    await expect(Array.fromAsync(storage.inventory())).rejects.toThrow(
      "Insecure evidence directory",
    );
    await chmod(dir, 0o700);
    const alias = join(root, "alias");
    await symlink(dir, alias);
    await expect(new LocalStorage(alias).publish(id, bytes)).rejects.toThrow(
      "Insecure evidence directory",
    );
    const file = join(root, "file");
    await writeFile(file, bytes, { mode: 0o700 });
    await refused(new LocalStorage(file).read(id, bytes.length), "Insecure evidence directory");
    expect(await successful(Array.fromAsync(storage.inventory()))).toEqual([]);
  });
});

describe("mounted key custody", () => {
  it("returns fresh key buffers and clears the fingerprint working buffer", async () => {
    const key = randomBytes(32);
    await writeFile(join(dir, "local.1.key"), key, { mode: 0o600 });
    const keys = new MountedKeys(dir);
    const first = await successful(keys.get(1));
    expect(first).toEqual(key);
    first.fill(0);
    expect(await successful(keys.get(1))).toEqual(key);
    const owned = await successful(keys.get(1));
    const get = vi.spyOn(keys, "get").mockResolvedValueOnce(owned);
    const fingerprint = await successful(keys.fingerprint(1));
    expect(fingerprint).toBe(createHash("sha256").update(key).digest("hex"));
    expect(get).toHaveBeenCalledWith(1);
    expect(owned).toEqual(Buffer.alloc(32));
    get.mockRestore();
    expect(await successful(keys.get(1))).toEqual(key);
  });

  it("rejects invalid versions, missing keys, unsafe path, mode, length and links", async () => {
    const keys = new MountedKeys(dir);
    // Even if a mislabeled key exists on disk, its version must not become usable.
    await writeFile(join(dir, "local.0.key"), randomBytes(32), { mode: 0o600 });
    for (const version of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(keys.get(version)).rejects.toThrow("Invalid key version");
    }
    await expect(keys.get(1)).rejects.toMatchObject({ code: "ENOENT" });
    const key = randomBytes(32);
    const path = join(dir, "local.1.key");
    await writeFile(path, key, { mode: 0o600 });
    // Test a parent alias first; O_NOFOLLOW on the final component does not protect this case.
    const alias = join(root, "alias");
    await symlink(dir, alias);
    await expect(new MountedKeys(alias).get(1)).rejects.toThrow("Invalid key path");
    await rm(path);
    const target = join(root, "target");
    await writeFile(target, key, { mode: 0o600 });
    await symlink(target, path);
    await expect(keys.get(1)).rejects.toThrow("Invalid key path");
    await rm(path);
    await link(target, path);
    await expect(keys.get(1)).rejects.toThrow("Invalid private file");
    await rm(path);
    await writeFile(path, key, { mode: 0o644 });
    await chmod(path, 0o644);
    await expect(keys.get(1)).rejects.toThrow("Invalid private file");
    await chmod(path, 0o600);
    await writeFile(path, key.subarray(0, 31));
    await expect(keys.get(1)).rejects.toThrow("Invalid private file");
    await writeFile(path, key);
    expect(await successful(keys.get(1))).toEqual(key);
  });
});
