/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { dispatcher, response, dispatcherStatus } = require("./dispatcher-support.cjs");

const task = { id: 1, job_id: "job", user_id: "user", email: "test@example.com", attempts: 1, day: "2026-09-24" };

test("stopping a standby never requeues or refunds the active dispatcher's tasks", async () => {
  const h = dispatcher({ query: async sql => sql.includes("pg_try_advisory_lock")
    ? { rows: [{ ok: false }] } : { rows: [{ n: 1 }], rowCount: 1 } });
  void h.api.acquireSingleInstanceLock();
  await h.flush();
  assert.equal(h.timers[0].ms, 30_000);
  await h.signals.SIGTERM();
  assert.deepEqual(h.exits, [0]);
  assert.equal(h.calls.filter(c => !c.sql.includes("pg_try_advisory_lock")).length, 0);
  assert.equal(await h.api.requeueOrphans(0), 0);
});

for (const status of [400, 401, 403, 404, 408, 500, 503, 504]) {
  test("HTTP " + status + " cannot report the verification engine as healthy", async () => {
    const h = dispatcher({ fetch: async () => response(status, "engine error") });
    await h.api.verify(task);
    assert.equal(h.api.getEngine().ok, false);
  });
}

for (const status of [401, 403, 404, 408, 500, 503, 504]) {
  test("HTTP " + status + " preserves even a final-attempt task without charging usage", async () => {
    const h = dispatcher({ fetch: async () => response(status, "unavailable") });
    await h.api.verify({ ...task, attempts: 3 });
    assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
    assert.equal(h.calls.find(c => c.sql.includes("attempts = greatest(attempts -")).args[1], 1);
    assert(h.calls.some(c => c.sql.includes("UPDATE daily_usage")));
  });
}

test("a rejected request still reaches its bounded retry limit", async () => {
  const h = dispatcher({ fetch: async () => response(400, "invalid request") });
  await h.api.verify({ ...task, attempts: 3 });
  assert.equal(h.calls.find(c => c.sql.includes("UPDATE task SET status = 'failed'")).args[1].error, "engine answered 400: invalid request");
  assert(h.calls.some(c => c.sql.includes("UPDATE daily_usage")));
});

test("offline pumping never claims tasks; timer retries independently of a long idle interval", async () => {
  let online = false;
  let requests = 0;
  const h = dispatcher({
    env: { DISPATCHER_IDLE_POLL_MS: "900000", DISPATCHER_HEARTBEAT_MS: "900000" },
    query: async sql => ({ rows: sql.includes("pg_try_advisory_lock") ? [{ ok: true }] : [], rowCount: 1 }),
    fetch: async url => {
      requests++;
      return response(online ? 200 : 503, url.endsWith("/health") ? { status: "ok" } : {});
    },
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.pump();
  assert.equal(h.calls.some(c => c.sql.includes("WITH cand")), false);
  assert.equal(h.timers.at(-1).ms, 30_000);
  await h.api.pump(); // A /wake request cannot skip the outage cooldown.
  assert.equal(requests, 1);
  online = true;
  h.advance(30_000);
  h.timers.at(-1).fn();
  await h.flush();
  assert.equal(h.api.getEngine().ok, true);
  assert(h.calls.some(c => c.sql.includes("WITH cand")));
  assert.equal(h.timers.at(-1).ms, 900_000);
});

test("an empty queue continues polling after the last task completes", async () => {
  let claimed = false;
  const h = dispatcher({
    env: { DISPATCHER_MIN_GAP_MS: "0" },
    query: async sql => {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("WITH cand") && !claimed) { claimed = true; return { rows: [task] }; }
      return { rows: [], rowCount: 1 };
    },
    fetch: async url => response(200, url.endsWith("/health") ? { status: "ok" } : { is_reachable: "safe" }),
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.pump();
  await h.flush();
  assert.equal(h.api.inFlight.size, 0);
  assert(h.calls.some(c => c.sql.includes("UPDATE task SET status = 'done'")));
  assert.equal(h.timers.filter(t => !t.cleared).at(-1).ms, 3000);
});

test("overlapping health probes share requests and cannot erase a newer verification failure", async () => {
  let finishHealth;
  let requests = 0;
  const h = dispatcher({ fetch: async url => {
    requests++;
    if (url.endsWith("/health")) return new Promise(resolve => { finishHealth = resolve; });
    return response(url.endsWith("/v1/usage") ? 200 : 503, {});
  } });
  const first = h.api.checkEngineHealth(), second = h.api.checkEngineHealth();
  assert.equal(requests, 1);
  await h.api.verify(task);
  finishHealth(response(200, { status: "ok" }));
  await Promise.all([first, second]);
  assert.equal(requests, 3);
  assert.equal(h.api.getEngine().ok, false);
});

for (const status of [200, 429]) {
  test("late HTTP " + status + " cannot clear an outage reported by another task", async () => {
    let completeOlder;
    let requests = 0;
    const h = dispatcher({ fetch: async () => ++requests === 1
      ? new Promise(resolve => { completeOlder = resolve; }) : response(503, "down") });
    const older = h.api.verify(task);
    await h.api.verify({ ...task, id: 2 });
    completeOlder(response(status, { is_reachable: "safe" }));
    await older;
    assert.equal(h.api.getEngine().ok, false);
  });
}

test("a task claimed during an outage is returned without contacting the engine", async () => {
  let finishClaim;
  let verifications = 0;
  const h = dispatcher({
    query: async sql => {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("WITH cand")) return new Promise(resolve => { finishClaim = resolve; });
      return { rows: [], rowCount: 1 };
    },
    fetch: async url => {
      if (url.endsWith("/health")) return response(200, { status: "ok" });
      if (url.endsWith("/v1/usage")) return response(200, {});
      verifications++;
      return response(503, "down");
    },
  });
  await h.api.acquireSingleInstanceLock();
  const pumping = h.api.pump();
  await new Promise(setImmediate);
  await h.api.verify({ ...task, id: 2 });
  finishClaim({ rows: [task] });
  await pumping;
  assert.equal(verifications, 1);
  assert(h.calls.some(c => c.sql.includes("attempts = greatest(attempts -") && c.args[0] === task.id && c.args[1] === 1));
});

for (const body of ["not JSON", null, {}, { is_reachable: "unexpected" }]) {
  test("malformed verification response stays unhealthy: " + JSON.stringify(body), async () => {
    const h = dispatcher({ fetch: async () => response(200, body) });
    await h.api.verify({ ...task, attempts: 3 });
    assert.equal(h.api.getEngine().ok, false);
    assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
    assert.equal(h.calls.find(c => c.sql.includes("attempts = greatest(attempts -")).args[1], 1);
  });
}

test("rate limiting reports an online engine and refunds the rejected attempt", async () => {
  const h = dispatcher({ fetch: async () => response(429, { error: "Rate limit per minute exceeded, please wait 5s" }) });
  await h.api.verify(task);
  assert.equal(h.api.getEngine().ok, true);
  assert(h.calls.some(c => c.sql.includes("UPDATE daily_usage")));
});

test("reading an interrupted response body marks the engine unhealthy", async () => {
  const h = dispatcher({ fetch: async () => ({ status: 200, ok: true, text: async () => { throw new Error("connection reset"); } }) });
  await h.api.verify({ ...task, attempts: 3 });
  assert.equal(h.api.getEngine().ok, false);
  assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
  assert.equal(h.calls.find(c => c.sql.includes("attempts = greatest(attempts -")).args[1], 1);
});

test("network failure preserves the task's retry allowance", async () => {
  const h = dispatcher();
  await h.api.verify({ ...task, attempts: 3 });
  assert.equal(h.api.getEngine().ok, false);
  assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
  assert.equal(h.calls.find(c => c.sql.includes("attempts = greatest(attempts -")).args[1], 1);
  assert(h.calls.some(c => c.sql.includes("UPDATE daily_usage")));
});

test("health checks validate both health payload and authenticated API access", async () => {
  const seen = [];
  const h = dispatcher({ fetch: async url => {
    seen.push(url);
    return url.endsWith("/health") ? response(200, { status: "ok" }) : response(401, "unauthorized");
  } });
  await h.api.checkEngineHealth();
  assert.equal(seen.length, 2);
  assert.equal(h.api.getEngine().ok, false);
  const healthy = dispatcher({ fetch: async url => response(200, url.endsWith("/health") ? { status: "ok" } : {}) });
  await healthy.api.checkEngineHealth();
  assert.equal(healthy.api.getEngine().ok, true);
  const badPayload = dispatcher({ fetch: async () => response(200, { status: "error" }) });
  await badPayload.api.checkEngineHealth();
  assert.equal(badPayload.api.getEngine().ok, false);
});

test("UI requires a fresh positive engine report as well as a fresh heartbeat", async () => {
  const fresh = { engineOk: true, engineCheckedAt: new Date().toISOString() };
  assert.equal((await dispatcherStatus(fresh)).online, true);
  for (const value of [{}, { engineOk: null }, { engineOk: true },
    { ...fresh, engineOk: false }, { ...fresh, engineCheckedAt: "invalid" },
    { ...fresh, engineCheckedAt: "2000-01-01T00:00:00Z" }]) {
    assert.equal((await dispatcherStatus(value)).online, false);
  }
  assert.equal((await dispatcherStatus(fresh, new Date("2000-01-01"))).online, false);
});

const later = (extra = {}) => ({
  is_reachable: "unknown",
  smtp: { error: { type: "AsyncSmtpError", message: "transient: 4.7.1 Try again later" } },
  debug: { smtp: { probes: [{ attempt: 1, stage: "catch_all", response: { code: "451", messages: ["4.7.1 Try again later"] } }] } },
  ...extra,
});

test("a 'try again later' unknown is rechecked after a wait, refunded meanwhile", async () => {
  for (const [attempts, wait] of [[1, 600_000], [2, 1_800_000]]) {
    const h = dispatcher({ fetch: async () => response(200, later()) });
    await h.api.verify({ ...task, attempts });
    assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
    const back = h.calls.find(c => c.sql.includes("attempts = greatest(attempts -"));
    assert.equal(back.args[1], 0, "the attempt counts toward the limit");
    assert.equal(back.args[3], wait);
    assert(h.calls.some(c => c.sql.includes("UPDATE daily_usage")));
  }
});

test("a greeting refused temporarily also waits and retries", async () => {
  const h = dispatcher({ fetch: async () => response(200, later({
    debug: { smtp: { probes: [{ attempt: 1, stage: "catch_all", error: "SMTP error: transient: 4.3.2 Service unavailable" }] } },
  })) });
  await h.api.verify(task);
  assert.equal(h.calls.find(c => c.sql.includes("attempts = greatest(attempts -")).args[3], 600_000);
});

test("the final attempt, blocked IPs and other unknowns are saved at once", async () => {
  for (const [attempts, body] of [
    [3, later()],
    [1, later({ smtp: { error: {}, description: "IpBlacklisted" } })],
    [1, later({ debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", error: "Timeout error: 45s" }] } } })],
    [1, later({ debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", response: { code: "550" } }] } } })],
    [1, { is_reachable: "safe", debug: later().debug }],
  ]) {
    const h = dispatcher({ fetch: async () => response(200, body) });
    await h.api.verify({ ...task, attempts });
    assert.equal(h.calls.find(c => c.sql.includes("UPDATE task SET status = 'done'")).args[1], body.is_reachable);
  }
});

test("deferred tasks are not claimed early, and an idle pump wakes when one is due", async () => {
  let claimed = false;
  const h = dispatcher({
    env: { DISPATCHER_IDLE_POLL_MS: "900000", DISPATCHER_MIN_GAP_MS: "0" },
    query: async sql => {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("WITH cand") && !claimed) { claimed = true; return { rows: [task] }; }
      return { rows: [], rowCount: 1 };
    },
    fetch: async url => response(200, url.endsWith("/health") ? { status: "ok" } : later()),
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.pump();
  await h.flush();
  const claim = h.calls.find(c => c.sql.includes("WITH cand")).sql;
  assert.equal(claim.match(/t\.retry_at IS NULL OR t\.retry_at <= now\(\)/g).length, 2);
  // First the refusing provider's 2-minute rest ends, then the deferred task falls due.
  assert.equal(h.timers.filter(t => !t.cleared).at(-1).ms, 121_000);
  h.advance(121_000);
  h.timers.filter(t => !t.cleared).at(-1).fn();
  await h.flush();
  assert.equal(h.timers.filter(t => !t.cleared).at(-1).ms, 480_000);
});

const lastClaimArgs = h => h.calls.filter(c => c.sql.includes("WITH cand")).at(-1).args;

test("checks start at most once per overall gap", async () => {
  const h = dispatcher({
    query: async sql => {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("WITH cand")) return { rows: [{ ...task, id: Math.random() }] };
      return { rows: [], rowCount: 1 };
    },
    fetch: async url => response(200, url.endsWith("/health") ? { status: "ok" } : { is_reachable: "safe" }),
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.pump();
  await h.flush();
  assert.equal(h.calls.filter(c => c.sql.includes("WITH cand")).length, 1);
  assert.equal(h.timers.filter(t => !t.cleared).at(-1).ms, 6000);
});

test("a provider rests between list checks; single checks don't wait for it", async () => {
  const gmail = { ...task, email: "someone@gmail.com" };
  let n = 0;
  const h = dispatcher({
    env: { DISPATCHER_MIN_GAP_MS: "0" },
    query: async sql => {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("WITH cand")) return { rows: n++ === 0 ? [gmail] : [] };
      return { rows: [], rowCount: 1 };
    },
    fetch: async url => response(200, url.endsWith("/health") ? { status: "ok" } : { is_reachable: "safe" }),
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.pump();
  await h.flush();
  const [, resting] = lastClaimArgs(h);
  assert.deepEqual([...resting], ["^(gmail|googlemail)\\.com$"]);
  assert.match(h.calls.find(c => c.sql.includes("WITH cand")).sql, /t\.priority > 0 OR NOT/);
  h.advance(20_001);
  await h.api.pump();
  assert.deepEqual([...lastClaimArgs(h)[1]], []);
});

test("unreachable mail servers are retried later and slow the provider down", async () => {
  const timeout = later({
    smtp: { error: { type: "IOError", message: "TCP connect timed out" } },
    debug: { smtp: { probes: ["gmail-smtp-in", "alt1", "alt2"].map(mx => ({
      attempt: 1, stage: "recipient", mx_host: mx, error: "I/O error: TCP connect timed out",
    })) } },
  });
  const h = dispatcher({ fetch: async () => response(200, timeout) });
  await h.api.verify({ ...task, email: "a@gmail.com" });
  assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
  assert.equal(h.calls.find(c => c.sql.includes("attempts = greatest(attempts -")).args[3], 600_000);
});

test("repeated unreachable results pause all checking, doubling each time", async () => {
  const timeout = later({
    debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", error: "I/O error: TCP connect timed out" }] } },
  });
  const h = dispatcher({ fetch: async () => response(200, timeout) });
  for (const email of ["a@gmail.com", "b@outlook.com"]) await h.api.verify({ ...task, email });
  assert.equal(h.api.pausedUntil(), 0, "two failures in a row are not enough");
  await h.api.verify({ ...task, email: "c@example.org" });
  const first = h.api.pausedUntil();
  for (const email of ["d@gmail.com", "e@outlook.com", "f@example.org"]) await h.api.verify({ ...task, email });
  // The harness clock stands still, so the second pause ends 20 minutes after "now", 10 after the first.
  assert.equal(h.api.pausedUntil() - first, 600_000);
});

test("dead domains never pause all checking", async () => {
  const failing = error => later({ debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", error }] } } });
  let reply = failing("I/O error: Connection refused (os error 111)");
  const h = dispatcher({ fetch: async () => response(200, reply) });
  // Refused connections come from a working network: those domains are dead.
  for (const email of ["a@dead-one.com", "b@dead-two.com", "c@dead-three.com", "d@dead-four.com"]) await h.api.verify({ ...task, email });
  assert.equal(h.api.pausedUntil(), 0);
  // Many timeouts at one domain only rest that domain.
  reply = failing("I/O error: TCP connect timed out");
  for (const email of ["a@silent.com", "b@silent.com", "c@silent.com", "d@silent.com"]) await h.api.verify({ ...task, email });
  assert.equal(h.api.pausedUntil(), 0);
  // An answer from any mail server in between starts the count again.
  await h.api.verify({ ...task, email: "e@quiet.com" });
  reply = later({ debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", response: { code: "450" } }] } } });
  await h.api.verify({ ...task, email: "f@answers.com" });
  reply = failing("I/O error: TCP connect timed out");
  await h.api.verify({ ...task, email: "g@hushed.com" });
  assert.equal(h.api.pausedUntil(), 0);
});

test("a blocked port 25 keeps addresses waiting without using up their tries, and tells the app", async () => {
  const timeout = later({
    debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", error: "I/O error: TCP connect timed out" }] } },
  });
  let reply = timeout;
  const h = dispatcher({
    query: async sql => sql.includes("pg_try_advisory_lock") ? { rows: [{ ok: true }] }
      : sql.includes(`FROM "user" WHERE role`) ? { rows: [{ email: "admin@example.com" }] }
      : { rows: [], rowCount: 1 },
    fetch: async () => response(200, reply),
    env: { BETTER_AUTH_URL: "https://app.example" },
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.verify({ ...task, id: 1, email: "a@gmail.com" });
  await h.api.verify({ ...task, id: 2, email: "b@outlook.com" });
  assert.equal(h.api.mailBlocked(), null);
  await h.api.verify({ ...task, id: 3, email: "c@example.org", attempts: 3 });
  await h.flush();
  assert.match(h.api.mailBlocked().reason, /time out/);
  // The third (and final) try went back uncounted; the first two get their tries back and wait no longer.
  const putBacks = h.calls.filter(c => c.sql.includes("attempts = greatest(attempts - $2"));
  assert.deepEqual([...putBacks.at(-1).args.slice(0, 2)], [3, 1]);
  assert.deepEqual([...h.calls.find(c => c.sql.includes("retry_at = NULL")).args[0]], [1, 2]);
  assert.equal(h.calls.some(c => c.sql.includes("status = 'done'")), false);
  const beat = h.calls.filter(c => c.sql.includes("INSERT INTO setting")).at(-1);
  assert.match(beat.args[0].mailBlocked.reason, /time out/);
  assert.deepEqual(h.mails.map(m => [m.to, m.subject]), [["admin@example.com", "Checking is paused: mail servers can't be reached"]]);
  // An answer from any mail server ends the block, and admins hear about it once.
  reply = { is_reachable: "safe" };
  await h.api.verify({ ...task, id: 4, email: "d@gmail.com" });
  await h.flush();
  assert.equal(h.api.mailBlocked(), null);
  assert.equal(h.mails.at(-1).subject, "Checking works again");
  // A new block soon after doesn't email again.
  reply = timeout;
  for (const [id, email] of [[5, "e@gmail.com"], [6, "f@outlook.com"], [7, "g@example.org"]]) await h.api.verify({ ...task, id, email });
  await h.flush();
  assert.ok(h.api.mailBlocked());
  assert.equal(h.mails.length, 2);
});

test("a self-check that can't open port 25 stops checking until a mail server answers", async () => {
  const report = (checked_at, status) => ({ checked_at, ip: "203.0.114.9", status,
    findings: [{ name: "port_25", status, detail: status === "fail" ? "Connecting to gmail-smtp-in.l.google.com on port 25 timed out." : "Outgoing port 25 is open." }] });
  let selfCheck = report(1790853526, "fail");
  const h = dispatcher({ fetch: async url => url.endsWith("/v1/self_check") ? response(200, selfCheck) : response(200, { is_reachable: "safe" }) });
  await h.api.readSelfCheck();
  assert.match(h.api.mailBlocked().reason, /port 25 timed out/);
  assert.ok(h.api.pausedUntil() > 0);
  await h.api.verify({ ...task, email: "a@gmail.com" });
  assert.equal(h.api.mailBlocked(), null);
  // The same report read again, or a new one while mail servers answer, doesn't block.
  await h.api.readSelfCheck();
  selfCheck = report(1790857126, "fail");
  await h.api.readSelfCheck();
  assert.equal(h.api.mailBlocked(), null);
});

test("customer domains on one hosting provider share its pace", async () => {
  const h = dispatcher({
    env: { DISPATCHER_MIN_GAP_MS: "0" },
    mx: { "b-shop.com": ["mx2.zoho.com."], "c-shop.com": ["mx.c-shop.com."] },
    fetch: async () => response(200, later({ mx: { records: ["mx.zoho.com.", "mx2.zoho.com."] } })),
  });
  // Zoho said "try later" for one customer domain, so Zoho rests.
  await h.api.verify({ ...task, email: "x@a-shop.com" });
  assert.deepEqual([...h.api.restingPatterns()], ["^(a-shop\\.com)$"]);
  // Another Zoho customer waits too and joins the pattern; a self-hosted domain doesn't.
  await h.api.lookupMailHost("b-shop.com");
  await h.api.lookupMailHost("c-shop.com");
  assert.equal(h.api.isResting("y@b-shop.com"), true);
  assert.equal(h.api.isResting("z@c-shop.com"), false);
  assert.deepEqual([...h.api.restingPatterns()], ["^(a-shop\\.com|b-shop\\.com)$"]);
});

test("Yandex and AOL customer domains pace with their consumer domains", async () => {
  const h = dispatcher({
    env: { DISPATCHER_MIN_GAP_MS: "0" },
    mx: { "shop.ru": ["mx.yandex.net."], "family.org": ["mx-aol.mail.gm0.yahoodns.net."] },
    fetch: async () => response(200, later()),
  });
  await h.api.lookupMailHost("shop.ru");
  await h.api.lookupMailHost("family.org");
  await h.api.verify({ ...task, email: "a@yandex.ru" });
  await h.api.verify({ ...task, email: "b@aol.com" });
  assert.equal(h.api.isResting("c@shop.ru"), true);
  assert.equal(h.api.isResting("d@family.org"), true);
  assert.deepEqual([...h.api.restingPatterns()].sort(), [
    "^(((yahoo|ymail|rocketmail)\\.[a-z.]+|aol\\.com|aim\\.com)|family\\.org)$",
    "^((yandex\\.(ru|com|by|kz|ua|com\\.tr)|ya\\.ru|narod\\.ru)|shop\\.ru)$",
  ]);
});

test("customer domains on privacy and small-business providers pace with them", async () => {
  const mx = {
    "a.example": ["mail.protonmail.ch."], "b.example": ["in1-smtp.messagingengine.com."],
    "c.example": ["mx1.privateemail.com."], "d.example": ["mx1.emailsrvr.com."],
    "e.example": ["aspmx1.migadu.com."], "f.example": ["mailserver.purelymail.com."],
    "g.example": ["mx00.gmx.net."],
  };
  const h = dispatcher({ env: { DISPATCHER_MIN_GAP_MS: "0" }, mx, fetch: async () => response(200, later()) });
  for (const domain of Object.keys(mx)) await h.api.lookupMailHost(domain);
  for (const [email, other] of [
    ["x@proton.me", "y@a.example"], ["x@fastmail.com", "y@b.example"], ["x@gmx.de", "y@g.example"],
  ]) {
    await h.api.verify({ ...task, email });
    assert.equal(h.api.isResting(other), true, other);
  }
  // Hosting providers without consumer domains: one customer's "try later" rests them all.
  for (const domain of ["c", "d", "e", "f"]) {
    await h.api.verify({ ...task, email: `x@${domain}.example` });
  }
  const resting = [...h.api.restingPatterns()];
  for (const domain of ["c", "d", "e", "f"]) {
    assert(resting.some(p => p.includes(`${domain}\\.example`)), domain);
  }
});

test("a refused sender address is saved at once without slowing the provider", async () => {
  const refused = {
    is_reachable: "unknown",
    smtp: { error: { type: "AsyncSmtpError", message: "transient: 4.1.8 Sender address rejected: Domain not found" }, description: "SenderRejected" },
    debug: { smtp: { probes: [{ attempt: 1, stage: "catch_all", response: { code: "450", messages: ["4.1.8 Sender address rejected: Domain not found"] } }] } },
  };
  const h = dispatcher({ env: { DISPATCHER_MIN_GAP_MS: "0" }, fetch: async () => response(200, refused) });
  await h.api.verify({ ...task, email: "a@gmail.com" });
  assert.deepEqual([...h.api.restingPatterns()], []);
  // Saved as a final answer: waiting won't change our sender address.
  assert(h.calls.some(c => c.sql.includes("status = 'done'")));
  assert.equal(h.calls.some(c => c.sql.includes("attempts = greatest(attempts -")), false);
});

test("an answer from a mail server resets the slow-down", async () => {
  let body = later();
  const h = dispatcher({ env: { DISPATCHER_MIN_GAP_MS: "0" }, fetch: async () => response(200, body) });
  await h.api.verify({ ...task, email: "a@gmail.com" });
  assert.deepEqual([...h.api.restingPatterns()], ["^(gmail|googlemail)\\.com$"]);
  h.advance(120_001);
  body = { is_reachable: "invalid", debug: later().debug };
  await h.api.verify({ ...task, email: "b@gmail.com" });
  assert.deepEqual([...h.api.restingPatterns()], []);
});

test("the engine's sending-setup self-check is kept for the admin page; old engines report nothing", async () => {
  const report = { checked_at: 1790853526, ip: "203.0.114.9", status: "fail",
    findings: [{ name: "reverse_dns", status: "fail", detail: "203.0.114.9 has no reverse DNS (PTR) name." }] };
  let reply = response(404, "not found");
  const h = dispatcher({ fetch: async url => url.endsWith("/v1/self_check") ? reply : response(200, {}) });
  await h.api.readSelfCheck();
  assert.equal(h.api.getSelfCheck(), null);
  reply = response(200, report);
  await h.api.readSelfCheck();
  const kept = JSON.parse(JSON.stringify(h.api.getSelfCheck()));
  assert.deepEqual(kept, { status: "fail", ip: "203.0.114.9", checkedAt: "2026-10-01T11:18:46.000Z",
    findings: [{ name: "reverse_dns", status: "fail", detail: "203.0.114.9 has no reverse DNS (PTR) name." }] });
  // A failed read keeps the last report.
  reply = response(503, "down");
  await h.api.readSelfCheck();
  assert.equal(h.api.getSelfCheck().status, "fail");
});

test("a finished list emails its owner once, marking it sent first", async () => {
  const finished = { id: "job-1", name: "Leads Oct", total: 1200, email: "owner@example.com", safe: 900, risky: 200, invalid: 80, unknown: 20, failed: 0 };
  let marked = 0;
  const h = dispatcher({
    env: { BETTER_AUTH_URL: "https://verify.example.com/" },
    query: async sql => {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("FROM job j JOIN \"user\"")) return { rows: [finished] };
      if (sql.includes("SET notified_at")) return { rowCount: marked++ === 0 ? 1 : 0 };
      return { rows: [], rowCount: 0 };
    },
  });
  await h.api.acquireSingleInstanceLock();
  await h.api.sendFinishedEmails();
  await h.api.sendFinishedEmails();
  assert.equal(h.mails.length, 1);
  assert.equal(h.mails[0].to, "owner@example.com");
  assert.equal(h.mails[0].url, "https://verify.example.com/dashboard/jobs/job-1");
  assert.match(h.mails[0].intro, /900 safe, 200 risky, 80 invalid, 20 unknown/);
  const select = h.calls.find(c => c.sql.includes("FROM job j JOIN"));
  assert.match(select.sql, /notify_email/);
  assert.match(select.sql, /interval '2 minutes'/);
  assert.match(select.sql, /notified_at IS NULL OR j\.notified_at < j\.finished_at/);
  const markAt = h.calls.findIndex(c => c.sql.includes("SET notified_at"));
  assert.ok(markAt > h.calls.indexOf(select));
  await h.close();
});

test("finished-list emails wait for the app address and need the lock", async () => {
  const query = async sql => sql.includes("pg_try_advisory_lock") ? { rows: [{ ok: true }] }
    : sql.includes("FROM job j JOIN") ? { rows: [{ id: "j", name: "x", total: 1, email: "a@b.c", safe: 1, risky: 0, invalid: 0, unknown: 0, failed: 0 }] }
    : { rows: [], rowCount: 1 };
  const standby = dispatcher({ env: { BETTER_AUTH_URL: "https://v.example.com" }, query });
  await standby.api.sendFinishedEmails();
  assert.equal(standby.calls.length, 0);
  const noUrl = dispatcher({ query });
  await noUrl.api.acquireSingleInstanceLock();
  await noUrl.api.sendFinishedEmails();
  assert.equal(noUrl.mails.length, 0);
  assert.equal(noUrl.calls.filter(c => c.sql.includes("SET notified_at")).length, 0);
  await standby.close();
  await noUrl.close();
});
