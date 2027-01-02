import { describe, expect, it } from "vitest";
import { SourceAdmission } from "../apps/api/src/source-admission.js";

const peer = "192.0.2.1";
const second = "192.0.2.2";

describe("source admission", () => {
  it("bounds login and API lanes independently and renews the window at its deadline", () => {
    let now = 1000;
    const limiter = new SourceAdmission(() => now);
    for (let i = 0; i < 60; i++) expect(limiter.admit(peer, "login")).toBe(true);
    for (let i = 0; i < 5; i++) expect(limiter.admit(peer, "login")).toBe(false);
    for (let i = 0; i < 180; i++) expect(limiter.admit(peer, "api")).toBe(true);
    expect(limiter.admit(peer, "api")).toBe(false);
    expect(limiter.admit(peer, "login")).toBe(false);
    now += 59999;
    expect(limiter.admit(peer, "login")).toBe(false);
    expect(limiter.admit(peer, "api")).toBe(false);
    now++;
    expect(limiter.admit(peer, "login")).toBe(true);
    expect(limiter.admit(peer, "api")).toBe(true);
    for (let i = 1; i < 60; i++) expect(limiter.admit(peer, "login")).toBe(true);
    expect(limiter.admit(peer, "login")).toBe(false);
  });

  it("isolates distinct peers and shares a bounded fallback for unknown peers", () => {
    const limiter = new SourceAdmission(() => 0);
    for (let i = 0; i < 60; i++) {
      expect(limiter.admit(peer, "login")).toBe(true);
      expect(limiter.admit(undefined, "login")).toBe(true);
    }
    expect(limiter.admit(peer, "login")).toBe(false);
    expect(limiter.admit(undefined, "login")).toBe(false);
    expect(limiter.admit("", "login")).toBe(false);
    expect(limiter.admit(second, "login")).toBe(true);
    expect(limiter.admit(undefined, "api")).toBe(true);
  });

  it("refuses a new peer at capacity without evicting live budgets", () => {
    let now = 0;
    const limiter = new SourceAdmission(() => now);
    for (let i = 0; i < 60; i++) expect(limiter.admit(peer, "login")).toBe(true);
    // One expired peer will become reclaimable before all the others.
    now++;
    for (let i = 0; i < 2047; i++) expect(limiter.admit(`fixture-${i}`, "api")).toBe(true);
    expect(limiter.admit("overflow", "login")).toBe(false);
    expect(limiter.admit(peer, "login")).toBe(false);
    expect(limiter.admit("fixture-0", "api")).toBe(true);
    now = 60000;
    expect(limiter.admit("overflow", "login")).toBe(true);
    expect(limiter.admit("another", "api")).toBe(false);
    now++;
    expect(limiter.admit("another", "api")).toBe(true);
    expect(limiter.admit("overflow", "login")).toBe(true);
  });

  it("renews an expired existing peer at capacity and preserves independent windows", () => {
    let now = 0;
    const limiter = new SourceAdmission(() => now);
    expect(limiter.admit(peer, "api")).toBe(true);
    now = 1;
    for (let i = 0; i < 2047; i++) expect(limiter.admit(`fixture-${i}`, "api")).toBe(true);
    now = 60000;
    expect(limiter.admit(peer, "api")).toBe(true);
    expect(limiter.admit("another", "login")).toBe(false);
    now++;
    expect(limiter.admit("another", "login")).toBe(true);
  });

  it("admits a fresh peer without throwing and retains exactly the configured capacity", () => {
    const limiter = new SourceAdmission(() => 0);
    // A missing internal window must never cause an exception or deny a legitimate fresh peer.
    let first = false;
    expect(() => {
      first = limiter.admit(peer, "api");
    }).not.toThrow();
    expect(first).toBe(true);
    for (let i = 1; i < 2048; i++) expect(limiter.admit(`capacity-${i}`, "api")).toBe(true);
    expect(limiter.admit("excess", "api")).toBe(false);
  });
});
