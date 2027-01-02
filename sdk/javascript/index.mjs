import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

export class UcapError extends Error {
  constructor(status, code, correlationId) {
    super(`UCAP ${code} (HTTP ${status})`);
    this.name = "UcapError";
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

function uuid(id) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)
  )
    throw new TypeError("Expected UUID");
  return id;
}

// Node's timer promise wraps cancellation in AbortError even when the
// signal carries a TimeoutError or a caller-provided reason. Preserve the
// same reason that request/fetch cancellation already exposes.
async function pause(ms, signal) {
  try {
    await sleep(ms, undefined, { signal });
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}

export class Ucap {
  #base;
  #token;
  #timeout;
  constructor({ baseUrl, token, timeoutMs = 12000 }) {
    const url = new URL(baseUrl);
    if (
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      url.pathname !== "/v1" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new TypeError("Expected http://127.0.0.1:PORT/v1");
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000)
      throw new TypeError("Invalid request timeout");
    this.#base = `${url.origin}/v1`;
    this.#token = token;
    this.#timeout = timeoutMs;
  }
  static async login(options, credentials, signal) {
    const client = new Ucap({ ...options, token: undefined });
    const session = await client.#send("POST", "session", credentials, signal);
    if (typeof session.token !== "string" || !session.token)
      throw new UcapError(200, "INVALID_SESSION");
    client.#token = session.token;
    return client;
  }
  async #send(method, path, body, signal, key) {
    if (!this.#token && !(method === "POST" && path === "session"))
      throw new UcapError(401, "NO_SESSION");
    const timeout = AbortSignal.timeout(this.#timeout);
    const bound = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const headers = {
      ...(this.#token ? { Authorization: `Bearer ${this.#token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key !== undefined ? { "Idempotency-Key": uuid(key) } : {}),
    };
    const request = {
      method,
      headers,
      signal: bound,
      redirect: "error",
      body: body ? JSON.stringify(body) : undefined,
    };
    for (let attempt = 0; ; attempt++) {
      bound.throwIfAborted();
      try {
        const response = await fetch(`${this.#base}/${path}`, request);
        const value = await response.json().catch((error) => {
          if (error instanceof SyntaxError)
            throw new UcapError(response.status, "INVALID_RESPONSE");
          throw error;
        });
        if (!response.ok) throw new UcapError(response.status, value.code, value.correlationId);
        return value;
      } catch (e) {
        bound.throwIfAborted();
        if (
          attempt ||
          (method !== "GET" && !key) ||
          !(
            e instanceof TypeError ||
            (e instanceof UcapError && [502, 503, 504].includes(e.status))
          )
        )
          throw e;
        await pause(200, bound);
      }
    }
  }
  async logout(signal) {
    try {
      return await this.#send("DELETE", "session", undefined, signal);
    } finally {
      this.#token = undefined;
    }
  }
  assets(signal) {
    return this.#send("GET", "assets", undefined, signal);
  }
  asset(id, signal) {
    return this.#send("GET", `assets/${uuid(id)}`, undefined, signal);
  }
  register(input, { key = randomUUID(), signal } = {}) {
    return this.#send("POST", "assets", input, signal, key);
  }
  start(id, { key = randomUUID(), signal } = {}) {
    return this.#send("POST", `assets/${uuid(id)}/assessments`, undefined, signal, key);
  }
  submitCiEvent(assetId, event, signal) {
    return this.#send(
      "POST",
      `assets/${uuid(assetId)}/ci-events`,
      event,
      signal,
      uuid(event.eventId),
    );
  }
  ciEvent(assetId, eventId, signal) {
    return this.#send(
      "GET",
      `assets/${uuid(assetId)}/ci-events/${uuid(eventId)}`,
      undefined,
      signal,
    );
  }
  async ciGate(assetId, event, { timeoutMs = 120000, signal } = {}) {
    const receipt = await this.ciEvent(assetId, event.eventId, signal);
    if (
      [
        "eventId",
        "version",
        "issuedAt",
        "repositoryId",
        "commit",
        "snapshotDigest",
        "signature",
      ].some((field) => receipt[field] !== event[field])
    )
      throw new UcapError(200, "CI_RECEIPT_MISMATCH");
    const assessment = await this.wait(uuid(receipt.id), { timeoutMs, signal });
    if (assessment.assessmentId !== receipt.id || assessment.assetId !== assetId)
      throw new UcapError(200, "CI_LINEAGE_MISMATCH");
    const result = { eventId: event.eventId, assessmentId: receipt.id, status: assessment.status };
    if (assessment.status !== "completed")
      return { ...result, gate: "blocked", reason: "ASSESSMENT_NOT_COMPLETED" };
    const report = assessment.report;
    const manifest = report?.manifest;
    if (
      !manifest ||
      manifest.assessmentId !== receipt.id ||
      manifest.assetId !== assetId ||
      manifest.snapshotDigest !== event.snapshotDigest ||
      manifest.source?.repositoryId !== event.repositoryId ||
      manifest.source?.commit !== event.commit ||
      !["pass", "blocked"].includes(report.gate)
    )
      throw new UcapError(200, "CI_LINEAGE_MISMATCH");
    const evidence = await this.evidence(uuid(report.evidenceId), signal);
    if (
      evidence.evidenceId !== report.evidenceId ||
      !isDeepStrictEqual(evidence.manifest, manifest)
    )
      throw new UcapError(200, "CI_EVIDENCE_MISMATCH");
    return { ...result, gate: report.gate, evidenceId: evidence.evidenceId };
  }
  assessment(id, signal) {
    return this.#send("GET", `assessments/${uuid(id)}`, undefined, signal);
  }
  evidence(id, signal) {
    return this.#send("GET", `evidence/${uuid(id)}`, undefined, signal);
  }
  cancel(id, version, signal) {
    return this.#send("POST", `assessments/${uuid(id)}/cancel`, { version }, signal);
  }
  async wait(id, { timeoutMs = 120000, signal } = {}) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3600000)
      throw new TypeError("Invalid wait timeout");
    const deadline = AbortSignal.timeout(timeoutMs);
    const bound = signal ? AbortSignal.any([signal, deadline]) : deadline;
    while (true) {
      const status = await this.assessment(id, bound);
      if (["completed", "failed", "canceled"].includes(status.status)) return status;
      await pause(2000, bound);
    }
  }
}
