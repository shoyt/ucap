// Controlled console response rehearsal. All rotation requests handled here are
// intercepted in the disposable browser and never reach the actual API. The
// real rotation and response-loss suites exercise the actual server separately.
import assert from "node:assert/strict";

export async function rotationStatusProbe(page) {
  const pattern = "**/v1/admin/key-rotations";
  const dialog = page.getByRole("dialog", { name: "Evidence key rotation" });
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  let scenario = "start";
  let readMode = "ok";
  let routeFailure = false;
  let posts = 0;
  let first;
  let exactRetry = false;
  const routeHandler = async (route) => {
    try {
      const request = route.request();
      if (request.method() === "GET") {
        if (readMode === "abort") {
          readMode = "ok";
          return route.abort("connectionreset");
        }
        const latest =
          scenario === "start"
            ? null
            : {
                id: "00000000-0000-4000-8000-000000000001",
                state: scenario === "cancel" ? "running" : "failed",
                target: 3,
                version: scenario === "cancel" ? 7 : 8,
              };
        return route.fulfill({
          status: 200,
          json: { activeVersion: 2, remaining: 1, retained: 1, latest, events: [] },
        });
      }
      assert.ok(request.method() === "POST");
      const raw = request.postData();
      const key = request.headers()["idempotency-key"];
      assert.ok(typeof raw === "string" && typeof key === "string");
      assert.ok(/^[a-f0-9-]{36}$/.test(key));
      const body = JSON.parse(raw);
      const version = { start: 0, cancel: 7, resume: 8 }[scenario];
      assert.ok(
        Object.keys(body).sort().join(",") === "action,target,ticket,version" &&
          body.action === scenario &&
          body.target === 3 &&
          body.version === version &&
          body.ticket === "ROT-322",
      );
      posts++;
      if (scenario === "start") {
        if (!first) {
          first = { raw, key };
          return route.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
        }
        assert.ok(posts === 2 && first.raw === raw && first.key === key);
        exactRetry = true;
        return route.fulfill({ status: 409, json: { code: "VERSION_OR_STATE_CONFLICT" } });
      }
      // Separate subsequent confirmation uses a new intent key and current
      // version rather than silently substituting a version into the old body.
      assert.ok(first && key !== first.key);
      if (scenario === "cancel") {
        readMode = "abort";
        return route.fulfill({
          status: 200,
          json: { id: "00000000-0000-4000-8000-000000000001", version: 8, replayed: false },
        });
      }
      return route.fulfill({ status: 403, json: { code: "FORBIDDEN" } });
    } catch {
      routeFailure = true;
      return route.abort("failed").catch(() => undefined);
    }
  };
  await page.route(pattern, routeHandler);
  try {
    await page.getByRole("button", { name: "Key rotation", exact: true }).click();
    await dialog.getByText("No rotations", { exact: true }).waitFor();
    await dialog.getByText("No rotation activity yet.", { exact: true }).waitFor();
    assert.ok(await button("Start rotation").isDisabled());
    await dialog.getByLabel("Change ticket").fill("invalid");
    await dialog.getByRole("checkbox").check();
    assert.ok(await button("Start rotation").isDisabled());
    await dialog.getByLabel("Change ticket").fill("ROT-322");
    await button("Start rotation").click();
    await dialog.getByText(/previous outcome is uncertain/).waitFor();
    assert.ok(await dialog.getByLabel("Change ticket").isDisabled());
    assert.ok(await dialog.getByRole("checkbox").isDisabled());
    await button("Retry same request").click();
    await dialog.getByText(/record changed/).waitFor();
    assert.ok(exactRetry && posts === 2);
    assert.equal(await button("Retry same request").count(), 0);
    assert.equal(await button("Start rotation").count(), 0);
    scenario = "cancel";
    await button("Refresh status").click();
    await dialog.getByText("Current request version 7").waitFor();
    await dialog.getByText(/Cancellation stops further rewraps/).waitFor();
    assert.ok(await button("Cancel rotation").isDisabled());
    await dialog.getByLabel("Change ticket").fill("ROT-322");
    await dialog.getByRole("checkbox").check();
    await button("Cancel rotation").click();
    await dialog.getByText(/Rotation request accepted. Refresh status/).waitFor();
    assert.equal(await button("Retry same request").count(), 0);
    assert.equal(await button("Cancel rotation").count(), 0);
    scenario = "resume";
    await button("Refresh status").click();
    await dialog.getByText("Current request version 8").waitFor();
    await dialog.getByText(/Check the original mounted keys/).waitFor();
    assert.ok(await button("Resume rotation").isDisabled());
    await dialog.getByLabel("Change ticket").fill("ROT-322");
    await dialog.getByRole("checkbox").check();
    await button("Resume rotation").click();
    await dialog.getByText(/Only the original local administrator/).waitFor();
    assert.equal(await button("Resume rotation").count(), 0);
    assert.ok(posts === 4 && !routeFailure);
    await button("Close").click();
    await dialog.waitFor({ state: "hidden" });
    return {
      exactRetry,
      conflictRequiresRefresh: true,
      cancelUsesCurrentVersion: true,
      acceptedReadFailureNoRetry: true,
      resumeForbidden: true,
      posts,
    };
  } finally {
    await page.unroute(pattern, routeHandler);
  }
}
