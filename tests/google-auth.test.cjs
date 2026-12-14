/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { require: requireTs } = require("tsx/cjs/api");
const { safeAuthRedirect, googleSignInError } = requireTs("../src/lib/auth-navigation.ts", __filename);
const root = path.resolve(__dirname, "..");

function load(file, env, imports = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, process: { env }, Set, Headers, URL,
    require(name) {
      if (name === "server-only") return {};
      if (name in imports) return imports[name];
      throw new Error("Unexpected import: " + name);
    },
  }, { filename: file });
  return exports;
}

test("Google stays disabled until both server credentials are configured", () => {
  const options = load("src/lib/google-auth.ts", {});
  for (const env of [{}, { GOOGLE_CLIENT_ID: "id" }, { GOOGLE_CLIENT_SECRET: "secret" },
    { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "  " }]) {
    assert.equal(options.googleSignInEnabled(env), false);
    assert.equal(Object.keys(options.googleAuthOptions(env).socialProviders).length, 0);
  }
  assert.equal(options.googleSignInEnabled({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" }), true);
});

test("auth return paths reject off-site, protocol-relative and backslash redirects", () => {
  for (const value of [undefined, ["/admin"], "https://evil.example", "//evil.example", "/\\evil.example",
    "javascript:alert(1)", "/\n/evil.example", "/\t/evil.example"]) {
    assert.equal(safeAuthRedirect(value), "/dashboard");
  }
  assert.equal(safeAuthRedirect("/dashboard/jobs?status=done#results"), "/dashboard/jobs?status=done#results");
  assert.equal(safeAuthRedirect("/admin"), "/admin");
  assert.match(googleSignInError("account_not_linked"), /confirm your email/);
  assert.match(googleSignInError("access_denied"), /cancelled/);
  assert.ok(!googleSignInError("<script>injected</script>").includes("<script>"));
});

test("Google OAuth through the actual auth configuration", async t => {
  const { betterAuth } = await import("better-auth");
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  const { admin } = await import("better-auth/plugins/admin");
  const access = await import("better-auth/plugins/admin/access");
  const authApi = await import("better-auth/api");
  const authCookies = await import("better-auth/cookies");
  const authCrypto = await import("better-auth/crypto");
  const twoFactorPlugin = await import("better-auth/plugins/two-factor");
  const { generateKeyPair, exportJWK, SignJWT } = await import("jose");
  const keys = await generateKeyPair("RS256");
  const publicKey = { ...await exportJWK(keys.publicKey), kid: "google-test-key", alg: "RS256", use: "sig" };
  const env = { GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "test-secret",
    ADMIN_EMAILS: "owner@example.com", DEFAULT_DAILY_CAP: "3000" };
  const baseURL = "https://verifier.test";
  let claims;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [publicKey] });
    if (url === "https://oauth2.googleapis.com/token") {
      const idToken = await new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: publicKey.kid })
        .setIssuer("https://accounts.google.com").setAudience(env.GOOGLE_CLIENT_ID)
        .setIssuedAt().setExpirationTime("5m").sign(keys.privateKey);
      return Response.json({ access_token: "google-test-access-token", token_type: "Bearer", expires_in: 3600,
        scope: "openid email profile", id_token: idToken });
    }
    throw new Error("Unexpected external request in OAuth test: " + url);
  });

  function fixture() {
    const data = { user: [], account: [], session: [], verification: [], twoFactor: [] };
    const activity = [], emails = [];
    const { auth } = load("src/lib/auth.ts", env, {
      "better-auth": { betterAuth: options => betterAuth({ ...options,
        baseURL, secret: "oauth-test-secret-only-0123456789-abcdef-0123456789",
        logger: { disabled: !process.env.AUTH_LOG }, rateLimit: { enabled: false },
      }) },
      "better-auth/adapters/drizzle": { drizzleAdapter: () => memoryAdapter(data) },
      "better-auth/api": authApi,
      "better-auth/cookies": authCookies,
      "better-auth/crypto": authCrypto,
      "@/lib/auth-navigation": { safeAuthRedirect },
      "better-auth/plugins/two-factor": twoFactorPlugin,
      "better-auth/next-js": { nextCookies: () => ({ id: "test-next-cookies" }) },
      "@/lib/admin-plugin": load("src/lib/admin-plugin.ts", env, {
        "better-auth/plugins/admin": { admin }, "better-auth/plugins/admin/access": access,
      }),
      "@/db": { db: {} }, "@/db/schema": {},
      "@/lib/activity": { logActivity: async (userId, type) => activity.push({ userId, type }) },
      "@/lib/mail": { sendActionEmail: async email => emails.push(email) },
      "@/lib/auth-ip": load("src/lib/auth-ip.ts", env),
      "@/lib/google-auth": load("src/lib/google-auth.ts", env),
    });
    const request = (route, body, cookie) => auth.handler(new Request(baseURL + "/api/auth" + route, {
      method: body ? "POST" : "GET",
      headers: { origin: baseURL, "content-type": "application/json", "x-real-ip": "203.0.113.20", ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }));
    const cookies = response => response.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
    async function begin(callbackURL = "/dashboard") {
      const response = await request("/sign-in/social", { provider: "google", callbackURL, errorCallbackURL: "/login" });
      assert.equal(response.status, 200);
      const body = await response.json();
      return { url: new URL(body.url), cookie: cookies(response) };
    }
    async function complete(profile, error) {
      const started = await begin();
      claims = { sub: "google-subject-1", name: "Google User", email: "person@example.com", email_verified: true,
        ...profile, ...(started.url.searchParams.get("nonce") ? { nonce: started.url.searchParams.get("nonce") } : {}) };
      const params = new URLSearchParams({ state: started.url.searchParams.get("state"), ...(error ? { error } : { code: "test-code" }) });
      return request("/callback/google?" + params, null, started.cookie);
    }
    async function existingUser(email, verified = true) {
      const context = await auth.$context;
      const user = await context.internalAdapter.createUser({ email, name: "Existing User", emailVerified: verified, dailyCap: 17 });
      const password = "existing-password-for-test";
      await context.internalAdapter.createAccount({ userId: user.id, accountId: user.id, providerId: "credential",
        password: await context.password.hash(password) });
      return { user, password };
    }
    return { auth, data, activity, emails, request, begin, complete, existingUser, cookies };
  }

  await t.test("authorization uses the configured Google client, exact callback and only identity scopes", async () => {
    const f = fixture();
    const { url } = await f.begin("/dashboard/jobs");
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(url.searchParams.get("client_id"), env.GOOGLE_CLIENT_ID);
    assert.equal(url.searchParams.get("redirect_uri"), baseURL + "/api/auth/callback/google");
    assert.equal(url.searchParams.get("prompt"), "select_account");
    assert.equal(url.searchParams.get("access_type"), "online");
    assert.deepEqual(url.searchParams.get("scope").split(" ").sort(), ["email", "openid", "profile"]);
    assert.ok(url.searchParams.get("state"));
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.ok(!url.toString().includes(env.GOOGLE_CLIENT_SECRET));
    const rejected = await f.request("/sign-in/social", { provider: "google", callbackURL: "https://evil.example" });
    assert.equal(rejected.status, 403);
  });

  await t.test("new Google users receive a session, daily allowance and existing signup hooks", async () => {
    const f = fixture();
    const result = await f.complete();
    assert.equal(result.status, 302);
    assert.equal(new URL(result.headers.get("location"), baseURL).href, baseURL + "/dashboard");
    assert.equal(f.data.user.length, 1);
    assert.equal(f.data.user[0].emailVerified, true);
    assert.equal(f.data.user[0].dailyCap, 3000);
    assert.equal(f.data.user[0].role, "user");
    assert.equal(f.data.account[0].providerId, "google");
    assert.notEqual(f.data.account[0].accessToken, "google-test-access-token");
    assert.equal(f.data.session.length, 1);
    assert.deepEqual(f.activity.map(a => a.type), ["signup", "login"]);
    assert.equal(f.emails.length, 0);
    const session = await f.request("/get-session", null, f.cookies(result));
    assert.equal((await session.json()).user.id, f.data.user[0].id);
  });

  await t.test("matching verified accounts keep their user ID, password and custom daily cap", async () => {
    const f = fixture();
    const { user, password } = await f.existingUser("person@example.com");
    const passwordHash = f.data.account[0].password;
    assert.equal((await f.complete()).status, 302);
    assert.equal(f.data.user.length, 1);
    assert.equal(f.data.user[0].id, user.id);
    assert.equal(f.data.user[0].dailyCap, 17);
    assert.equal(f.data.account.length, 2);
    assert.equal(f.data.account.find(a => a.providerId === "credential").password, passwordHash);
    assert.equal(f.data.account.find(a => a.providerId === "google").userId, user.id);
    assert.equal((await f.request("/sign-in/email", { email: user.email, password })).status, 200);
    await f.complete();
    assert.equal(f.data.account.length, 2);
  });

  await t.test("unverified local accounts cannot silently acquire a Google login", async () => {
    const f = fixture();
    await f.existingUser("person@example.com", false);
    const result = await f.complete();
    assert.match(result.headers.get("location"), /error=account_not_linked/);
    assert.equal(f.data.account.length, 1);
    assert.equal(f.data.session.length, 0);
  });

  await t.test("unverified Google email cannot create an authenticated session", async () => {
    const f = fixture();
    const result = await f.complete({ email_verified: false });
    assert.match(result.headers.get("location"), /error=email_not_verified/);
    assert.equal(f.data.session.length, 0);
    assert.equal(f.emails.length, 1);
  });

  await t.test("suspended users cannot bypass their ban with Google", async () => {
    const f = fixture();
    const { user } = await f.existingUser("person@example.com");
    await (await f.auth.$context).internalAdapter.updateUser(user.id, { banned: true });
    const result = await f.complete();
    assert.match(result.headers.get("location"), /error=BANNED_USER/);
    assert.equal(f.data.session.length, 0);
  });

  await t.test("cancellation and missing state return to login without creating an account", async () => {
    const f = fixture();
    const cancelled = await f.complete({}, "access_denied");
    assert.match(cancelled.headers.get("location"), /\/login\?error=access_denied/);
    const noState = await f.request("/callback/google?code=untrusted");
    assert.match(noState.headers.get("location"), /\/login\?error=state_not_found/);
    assert.equal(f.data.user.length, 0);
    assert.equal(f.data.session.length, 0);
  });

  await t.test("configured administrators retain the normal signup role assignment", async () => {
    const f = fixture();
    await f.complete({ email: "owner@example.com" });
    assert.equal(f.data.user[0].role, "admin");
  });

  await t.test("Admin cannot use Better Auth endpoints to mutate or impersonate a protected owner", async () => {
    const f = fixture();
    const { user: owner } = await f.existingUser("protected@example.com");
    const { user: manager, password } = await f.existingUser("manager@example.com");
    const adapter = (await f.auth.$context).internalAdapter;
    await adapter.updateUser(owner.id, { role: "super_admin" });
    await adapter.updateUser(manager.id, { role: "admin" });
    const signedIn = await f.request("/sign-in/email", { email: manager.email, password });
    const cookie = f.cookies(signedIn);
    for (const endpoint of ["set-role", "update-user", "remove-user", "ban-user", "unban-user",
      "set-user-password", "impersonate-user", "create-user", "list-user-sessions", "revoke-user-session", "revoke-user-sessions"]) {
      const result = await f.request("/admin/" + endpoint, { userId: owner.id, role: "user",
        data: { role: "user", name: "changed" }, newPassword: "attacker-password", email: "attacker@example.com" }, cookie);
      assert.ok([403, 404, 405].includes(result.status), endpoint + " must be unavailable");
    }
    assert.equal((await adapter.findUserById(owner.id)).role, "super_admin");
    assert.equal((await adapter.findUserById(owner.id)).name, "Existing User");
    const escalate = await f.request("/update-user", { role: "super_admin" }, cookie);
    assert.ok(escalate.status < 500);
    assert.equal((await adapter.findUserById(manager.id)).role, "admin");
  });

  await t.test("Google sign-in preserves a previously bootstrapped Super Admin role", async () => {
    const f = fixture();
    const { user } = await f.existingUser("person@example.com");
    await (await f.auth.$context).internalAdapter.updateUser(user.id, { role: "super_admin" });
    const result = await f.complete();
    assert.equal(result.status, 302);
    assert.equal(f.data.user[0].role, "super_admin");
  });

  await t.test("two-factor login needs a code, logs one login, and backup codes work once", async () => {
    // What an authenticator app does with the scanned key (RFC 6238, SHA-1, 6 digits, 30 s).
    const authenticator = base32Key => ({ totp: async () => {
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
      const bits = [...base32Key.replace(/=+$/, "")].map(c => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
      const key = Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)));
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
      const mac = require("node:crypto").createHmac("sha1", key).update(counter).digest();
      const offset = mac[mac.length - 1] & 15;
      return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, "0");
    } });
    const f = fixture();
    const { user, password } = await f.existingUser("twofa@example.com");
    const login = () => f.request("/sign-in/email", { email: user.email, password });
    let cookie = f.cookies(await login());
    f.activity.length = 0;

    assert.equal((await f.request("/two-factor/enable", { password: "wrong-password-for-test" }, cookie)).status, 400);
    const enabled = await f.request("/two-factor/enable", { password }, cookie);
    assert.equal(enabled.status, 200);
    const { totpURI, backupCodes } = await enabled.json();
    assert.equal(backupCodes.length, 10);
    const uri = new URL(totpURI);
    assert.equal(uri.protocol, "otpauth:");
    assert.equal(uri.searchParams.get("issuer"), "Email Verifier");
    const otp = authenticator(uri.searchParams.get("secret"));
    assert.equal((await f.auth.$context.then(c => c.internalAdapter.findUserById(user.id))).twoFactorEnabled, false,
      "2FA stays off until a code from the app is confirmed");
    assert.equal((await f.request("/two-factor/verify-totp", { code: "000000" }, cookie)).status, 401);
    const confirmed = await f.request("/two-factor/verify-totp", { code: await otp.totp() }, cookie);
    assert.equal(confirmed.status, 200);
    cookie = f.cookies(confirmed);
    assert.equal((await f.auth.$context.then(c => c.internalAdapter.findUserById(user.id))).twoFactorEnabled, true);
    assert.deepEqual(f.activity.map(a => a.type), ["two_factor_enabled"]);

    // The password alone only opens a short-lived code challenge.
    f.activity.length = 0;
    const challenged = await login();
    assert.equal(challenged.status, 200);
    assert.deepEqual(await challenged.json(), { twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    const pending = f.cookies(challenged);
    assert.ok(!/session_token=[^;]/.test(pending), "no session before the code");
    assert.equal(await (await f.request("/get-session", null, pending)).json(), null);
    assert.equal((await f.request("/two-factor/verify-totp", { code: "000000" }, pending)).status, 401);
    const passed = await f.request("/two-factor/verify-totp", { code: await otp.totp() }, pending);
    assert.equal(passed.status, 200);
    assert.equal((await (await f.request("/get-session", null, f.cookies(passed))).json()).user.id, user.id);
    assert.deepEqual(f.activity.map(a => a.type), ["login"]);

    const backupLogin = async () => f.request("/two-factor/verify-backup-code", { code: backupCodes[0] }, f.cookies(await login()));
    assert.equal((await backupLogin()).status, 200);
    assert.equal((await backupLogin()).status, 401, "a backup code works only once");

    // Google sign-in must not skip the code either.
    f.activity.length = 0;
    const sessionsBefore = f.data.session.length;
    const google = await f.complete({ email: user.email });
    assert.equal(google.status, 302);
    assert.equal(google.headers.get("location"), "/login?twoFactor=1&next=%2Fdashboard");
    const googlePending = f.cookies(google);
    assert.equal(f.data.session.length, sessionsBefore, "the Google session is discarded until the code");
    assert.equal(await (await f.request("/get-session", null, googlePending)).json(), null);
    assert.equal((await f.request("/two-factor/verify-totp", { code: "000000" }, googlePending)).status, 401);
    const googlePassed = await f.request("/two-factor/verify-totp", { code: await otp.totp() }, googlePending);
    assert.equal(googlePassed.status, 200);
    assert.equal((await (await f.request("/get-session", null, f.cookies(googlePassed))).json()).user.id, user.id);
    assert.deepEqual(f.activity.map(a => a.type), ["login"]);

    f.activity.length = 0;
    const newCodes = await f.request("/two-factor/generate-backup-codes", { password }, cookie);
    assert.equal(newCodes.status, 200);
    assert.notDeepEqual((await newCodes.json()).backupCodes, backupCodes);
    assert.equal((await f.request("/two-factor/verify-backup-code", { code: backupCodes[1] }, f.cookies(await login()))).status, 401,
      "old backup codes stop working after new ones are made");

    assert.equal((await f.request("/two-factor/disable", { password: "wrong-password-for-test" }, cookie)).status, 400);
    const disabled = await f.request("/two-factor/disable", { password }, cookie);
    assert.equal(disabled.status, 200);
    assert.deepEqual(f.activity.map(a => a.type), ["backup_codes_regenerated", "two_factor_disabled"]);
    assert.equal(f.data.twoFactor.length, 0);
    const plain = await login();
    assert.ok(/session_token=[^;]/.test(f.cookies(plain)), "password alone works again once 2FA is off");
  });
});
