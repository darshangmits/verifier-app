/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { require: requireTs } = require("tsx/cjs/api");
const { isPublicAddress, sendWebhook, webhookSignature, webhookUrlProblem } = requireTs("../src/lib/webhook-send.ts", __filename);

test("webhooks only go to public https URLs", () => {
  assert.equal(webhookUrlProblem("https://hooks.example.com/verifier"), null);
  for (const bad of ["http://hooks.example.com/x", "ftp://example.com", "not a url", "https://user:pw@example.com/",
    "https://127.0.0.1/", "https://10.1.2.3/", "https://192.168.1.10/x", "https://169.254.169.254/latest/meta-data",
    "https://[::1]/", "https://[fd00::1]/", "https://localhost/", "https://printer.local/", "https://db.internal/"]) {
    assert.ok(webhookUrlProblem(bad), bad);
  }
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2606:4700::1111"), true);
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.5.4", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
});

test("a host name that points to a private address is refused before connecting", async () => {
  // "localhost" is refused by name; this one resolves through DNS to 127.0.0.1.
  const result = await sendWebhook("https://127.0.0.1.nip.io/hook", "s", "webhook.test", {});
  assert.equal(result.ok, false);
  assert.ok(/private address|Couldn't find/.test(result.error), result.error);
  const direct = await sendWebhook("https://127.0.0.1:8788/v1/check_email", "s", "webhook.test", {});
  assert.equal(direct.ok, false);
  assert.match(direct.error, /public internet/);
});

test("the signature is an HMAC of the timestamp and the exact body", () => {
  const body = JSON.stringify({ event: "job.finished", job: { id: "x" } });
  const expected = createHmac("sha256", "whsec_test").update(`1700000000.${body}`).digest("hex");
  assert.equal(webhookSignature("whsec_test", "1700000000", body), expected);
  assert.notEqual(webhookSignature("whsec_other", "1700000000", body), expected);
});
