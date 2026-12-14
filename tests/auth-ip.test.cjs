/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { require: requireTs } = require("tsx/cjs/api");
const { authIpOptions } = requireTs("../src/lib/auth-ip.ts", __filename);

test("VPS auth uses the proxy's overwritten IP, ignoring a spoofed forwarded chain", async () => {
  const { getIP, createRateLimitKey } = await import("@better-auth/core/utils/ip");
  const options = { advanced: { ipAddress: authIpOptions({}) } };
  const first = getIP(new Headers({ "x-real-ip": "203.0.113.10", "x-forwarded-for": "1.1.1.1, 2.2.2.2" }), options);
  const second = getIP(new Headers({ "x-real-ip": "203.0.113.11", "x-forwarded-for": "1.1.1.1" }), options);
  assert.equal(first, "203.0.113.10");
  assert.equal(second, "203.0.113.11");
  assert.notEqual(createRateLimitKey(first, "/sign-in/email"), createRateLimitKey(second, "/sign-in/email"));
});

test("managed hosting can select its trusted header without trusting arbitrary chains", async () => {
  const { getIPFromHeader } = await import("@better-auth/core/utils/ip");
  assert.deepEqual(authIpOptions({ VERCEL: "1" }), { ipAddressHeaders: ["x-forwarded-for"] });
  assert.deepEqual(authIpOptions({ AUTH_IP_HEADER: "CF-Connecting-IP" }), { ipAddressHeaders: ["cf-connecting-ip"] });
  assert.equal(getIPFromHeader("198.51.100.10, 127.0.0.1", authIpOptions({ VERCEL: "1" })), null);
  assert.throws(() => authIpOptions({ AUTH_IP_HEADER: "x-untrusted-header" }), /AUTH_IP_HEADER/);
});
