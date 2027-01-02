import { expect, vi } from "vitest";

// Invoke the actual command entrypoint with controlled adapters and capture
// its process contract without starting a child or changing our exit status.
export async function command(load: () => Promise<unknown>) {
  const previous = process.exitCode;
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    process.exitCode = 0;
    vi.resetModules();
    const [outcome] = await Promise.allSettled([load()]);
    expect(outcome.status).toBe("fulfilled");
    return {
      code: process.exitCode,
      logs: log.mock.calls.slice(),
      errors: error.mock.calls.slice(),
    };
  } finally {
    process.exitCode = previous;
    log.mockRestore();
    error.mockRestore();
  }
}
