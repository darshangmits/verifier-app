/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { Client, Pool } = require("pg");
const { dispatcher, response, root } = require("./dispatcher-support.cjs");
const { jobs, stats, feedback } = require("./jobs-support.cjs");

function runMigrations(url, script = "scripts/migrate.ts") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", script], {
      cwd: root, windowsHide: true,
      env: { ...process.env, DATABASE_URL: url, APP_TIMEZONE: "Asia/Kolkata", DOTENV_PATH: path.join(root, "tests/nonexistent.env") },
    });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.on("error", reject);
    child.on("exit", code => resolve({ code, output }));
  });
}

test("PostgreSQL recovery, accounting, locking and migration regressions",
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const admin = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  const name = "verifier_regression_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = "/" + name;
  let pool;
  let h;
  try {
    await admin.query('CREATE DATABASE "' + name + '"');
    pool = new Pool({ connectionString: url.toString(), max: 10 });
    for (const file of ["0000_init.sql", "0001_settings.sql", "0002_daily_usage.sql", "0004_pending_queue_index.sql", "0006_task_retry_at.sql", "0007_bulk_controls.sql", "0008_google_sheets.sql", "0009_unknown_results_idx.sql", "0010_delivery_reports.sql", "0011_job_notify.sql", "0012_task_reuse.sql", "0013_api_webhooks_public.sql", "0014_job_share.sql"]) {
      await pool.query(fs.readFileSync(path.join(root, "drizzle", file), "utf8"));
    }
    const reset = async (fetch = async () => response(200, { is_reachable: "safe" })) => {
      if (h) await h.close();
      await pool.query('TRUNCATE "user", setting CASCADE');
      await pool.query('INSERT INTO "user" (id, name, email, email_verified, updated_at, daily_cap) VALUES ($1, $1, $2, true, now(), 2)', ["test-user", "test@example.com"]);
      h = dispatcher({ pool, fetch, timezone: "Asia/Kolkata" });
      await h.api.acquireSingleInstanceLock();
    };
    const addJob = async (count = 1, status = "queued") => {
      const { rows: [job] } = await pool.query(
        "INSERT INTO job (user_id, kind, name, total, status) VALUES ('test-user', 'bulk', 'Test', $1, $2) RETURNING id", [count, status]);
      for (let i = 0; i < count; i++) await pool.query(
        "INSERT INTO task (job_id, user_id, idx, email) VALUES ($1, 'test-user', $2, $3)",
        [job.id, i, "person" + i + "@example.com"]);
      return job.id;
    };
    const used = async () => (await pool.query("SELECT coalesce(sum(used), 0)::int AS n FROM daily_usage")).rows[0].n;

    const submit = (service, count, userId = "test-user") => service.createJob({
      userId, kind: "bulk", name: "Capacity test",
      contacts: Array.from({ length: count }, (_, i) => ({ email: `person${i}@example.com` })),
    });
    const pending = async () => (await pool.query("SELECT count(*)::int AS n FROM task WHERE status IN ('queued','running')")).rows[0].n;


    await t.test("pause survives recovery and resume never repeats a saved result", async () => {
      await reset();
      await pool.query('UPDATE "user" SET daily_cap=10');
      const service = jobs(pool);
      const created = await submit(service, 3);
      const first = await h.api.claim();
      await h.api.verify(first);
      const interrupted = await h.api.claim();
      assert.equal(await service.setJobPaused(created.job.id, "test-user", true), "paused");
      assert.equal(await service.setJobPaused(created.job.id, "test-user", true), "paused");
      assert.equal(await h.api.claim(), null);
      assert.equal(await h.api.requeueOrphans(0), 1);
      assert.equal(await h.api.claim(), null);
      assert.equal(await used(), 1);
      assert.equal((await pool.query("SELECT status FROM task WHERE id=$1", [interrupted.id])).rows[0].status, "queued");
      await h.close();
      h = dispatcher({ pool, timezone: "Asia/Kolkata", fetch: async () => response(200, { is_reachable: "safe" }) });
      await h.api.acquireSingleInstanceLock();
      await h.api.requeueOrphans(0);
      await h.api.finishReadyJobs();
      assert.equal(await h.api.claim(), null);
      await service.setJobPaused(created.job.id, "test-user", false);
      await service.setJobPaused(created.job.id, "test-user", false);
      for (let i = 0; i < 2; i++) {
        const next = await h.api.claim();
        assert.notEqual(next.id, first.id);
        await h.api.verify(next);
      }
      assert.equal(await h.api.claim(), null);
      assert.equal(await used(), 3);
      assert.equal((await pool.query("SELECT attempts FROM task WHERE id=$1", [first.id])).rows[0].attempts, 1);
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [created.job.id])).rows[0].status, "done");
    });

    await t.test("due 'try again later' retries wait until the list's untried addresses are done", async () => {
      await reset();
      await pool.query('UPDATE "user" SET daily_cap=10');
      const created = await submit(jobs(pool), 3);
      // The first address was tried once and its wait is over.
      const [retry] = (await pool.query("SELECT id FROM task WHERE job_id=$1 ORDER BY id LIMIT 1", [created.job.id])).rows;
      await pool.query("UPDATE task SET attempts=1, retry_at=now() - interval '1 minute' WHERE id=$1", [retry.id]);
      const order = [];
      for (let i = 0; i < 3; i++) {
        const next = await h.api.claim();
        order.push(next.id);
        await h.api.verify(next);
      }
      assert.equal(order.at(-1), retry.id);
    });

    await t.test("pause and a concurrent claim settle without losing queued or completed rows", async () => {
      await reset();
      const created = await submit(jobs(pool), 2);
      const [, claimed] = await Promise.all([jobs(pool).setJobPaused(created.job.id, "test-user", true), h.api.claim()]);
      if (claimed) await h.api.verify(claimed);
      assert.equal(await h.api.claim(), null);
      const counts = await jobs(pool).jobCounts(created.job.id);
      assert.equal((counts.safe || 0) + (counts.queued || 0), 2);
      assert.equal(counts.cancelled || 0, 0);
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [created.job.id])).rows[0].status, "paused");
    });

    await t.test("Stop wins a concurrent Resume and new lists preserve previous results", async () => {
      await reset();
      await pool.query('UPDATE "user" SET daily_cap=10');
      const service = jobs(pool);
      const created = await submit(service, 3);
      await h.api.verify(await h.api.claim());
      await service.setJobPaused(created.job.id, "test-user", true);
      const results = await Promise.allSettled([
        service.cancelJob(created.job.id, "test-user"),
        service.setJobPaused(created.job.id, "test-user", false),
      ]);
      assert.equal(results[0].status, "fulfilled");
      assert.equal(await h.api.claim(), null);
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [created.job.id])).rows[0].status, "cancelled");
      const before = await pool.query("SELECT id,status,result FROM task WHERE job_id=$1 ORDER BY id", [created.job.id]);
      await assert.rejects(service.setJobPaused(created.job.id, "test-user", false), error => error.status === 409);
      const next = await submit(service, 1);
      assert.notEqual(next.job.id, created.job.id);
      await h.api.verify(await h.api.claim());
      assert.deepEqual((await pool.query("SELECT id,status,result FROM task WHERE job_id=$1 ORDER BY id", [created.job.id])).rows, before.rows);
    });

    await t.test("paused lists retain their capacity and other accounts cannot control them", async () => {
      await reset();
      const service = jobs(pool, { MAX_PENDING_PER_USER: "2" });
      const created = await submit(service, 2);
      await service.setJobPaused(created.job.id, "test-user", true);
      await assert.rejects(submit(service, 1), error => error.status === 429);
      await pool.query('INSERT INTO "user" (id,name,email,email_verified,updated_at) VALUES ($1,$1,$2,true,now())', ["other-user", "other@example.com"]);
      await assert.rejects(service.setJobPaused(created.job.id, "other-user", false), error => error.status === 403);
      await assert.rejects(service.cancelJob(created.job.id, "other-user"), error => error.status === 403);
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [created.job.id])).rows[0].status, "paused");
      await service.cancelJob(created.job.id, "test-user");
      await submit(service, 1);
    });

    await t.test("duplicates retain contact columns, consume no usage, and never enter the queue", async () => {
      await reset();
      const service = jobs(pool);
      const created = await service.createJob({
        userId: "test-user", kind: "bulk", name: "Duplicates", columns: ["Name"],
        contacts: [{ email: "person@example.com", contact: { Name: "First" } },
          { email: " PERSON@EXAMPLE.COM ", contact: { Name: "Second" } },
          { email: "person@example.com", contact: { Name: "Third" } }],
      });
      assert.equal(created.job.total, 3);
      assert.equal(created.duplicates, 2);
      assert.equal(created.skipped, 0);
      await h.api.verify(await h.api.claim());
      assert.equal(await h.api.claim(), null);
      assert.equal(await used(), 1);
      const rows = (await pool.query("SELECT status,attempts,contact FROM task WHERE job_id=$1 ORDER BY idx", [created.job.id])).rows;
      assert.deepEqual(rows.map(row => row.status), ["done", "duplicate", "duplicate"]);
      assert.deepEqual(rows.map(row => row.attempts), [1, 0, 0]);
      assert.deepEqual(rows.map(row => row.contact.Name), ["First", "Second", "Third"]);
      assert.equal((await service.jobCounts(created.job.id)).duplicate, 2);
    });

    await t.test("retry and recovery timestamps remain visible to incremental polling", async () => {
      await reset();
      const created = await submit(jobs(pool), 1);
      const running = await h.api.claim();
      const before = (await pool.query("SELECT updated_at::text AS at FROM task WHERE id=$1", [running.id])).rows[0].at;
      await h.api.putBack(running, true);
      const changed = await pool.query("SELECT status,started_at,finished_at FROM task WHERE job_id=$1 AND updated_at > $2::timestamptz", [created.job.id, before]);
      assert.equal(changed.rows.length, 1);
      assert.deepEqual(changed.rows[0], { status: "queued", started_at: null, finished_at: null });
    });

    await t.test("concurrent lists cannot exceed the owner's combined pending limit", async () => {
      await reset();
      const service = jobs(pool, { MAX_PENDING_PER_USER: "3", MAX_PENDING_GLOBAL: "10" });
      const results = await Promise.allSettled([submit(service, 2), submit(service, 2)]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(results.find(r => r.status === "rejected").reason.status, 429);
      assert.equal(await pending(), 2);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM job")).rows[0].n, 1);
      const running = await h.api.claim();
      await assert.rejects(submit(service, 2), e => e.status === 429);
      await h.api.verify(running);
      await submit(service, 2);
      assert.equal(await pending(), 3);
    });

    await t.test("global capacity is enforced across concurrent submissions by different users", async () => {
      await reset();
      await pool.query('INSERT INTO "user" (id,name,email,updated_at) VALUES ($1,$1,$2,now())', ["other-user", "other@example.com"]);
      const service = jobs(pool, { MAX_PENDING_PER_USER: "4", MAX_PENDING_GLOBAL: "5" });
      const results = await Promise.allSettled([submit(service, 3), submit(service, 3, "other-user")]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(results.find(r => r.status === "rejected").reason.status, 429);
      assert.equal(await pending(), 3);
    });

    await t.test("duplicates and skipped addresses do not consume pending capacity", async () => {
      await reset();
      const service = jobs(pool, { MAX_PENDING_PER_USER: "1" });
      const result = await service.createJob({ userId: "test-user", kind: "bulk", name: "Mixed",
        contacts: [{ email: "one@example.com" }, { email: "ONE@example.com" }, { email: "invalid" }] });
      assert.equal(result.queued, 1);
      assert.equal(result.skipped, 1);
      const skipped = await service.createJob({ userId: "test-user", kind: "bulk", name: "Skipped",
        contacts: [{ email: "invalid-again" }] });
      assert.equal(skipped.job.status, "done");
      assert.equal(await pending(), 1);
      await service.cancelJob(result.job.id, "test-user");
      await submit(service, 1);
      assert.equal(await pending(), 1);
    });

    await t.test("recent results are reused without a check; unknown and stale ones are checked again", async () => {
      await reset(async () => response(200, { is_reachable: "safe" }));
      await pool.query('UPDATE "user" SET daily_cap=10');
      const service = jobs(pool);
      const first = await service.createJob({ userId: "test-user", kind: "bulk", name: "First",
        contacts: [{ email: "keep@example.com" }, { email: "old@example.com" }] });
      await h.api.verify(await h.api.claim());
      await h.api.verify(await h.api.claim());
      await pool.query("UPDATE task SET finished_at = now() - interval '40 days' WHERE job_id=$1 AND email='old@example.com'", [first.job.id]);
      await pool.query("INSERT INTO task (job_id, user_id, idx, email, status, reachable, finished_at) VALUES ($1, 'test-user', 2, 'maybe@example.com', 'done', 'unknown', now())", [first.job.id]);
      const before = await used();

      const second = await service.createJob({ userId: "test-user", kind: "bulk", name: "Second", reuseDays: 30,
        contacts: [{ email: "KEEP@example.com" }, { email: "old@example.com" }, { email: "maybe@example.com" }] });
      assert.equal(second.reused, 1);
      assert.equal(second.queued, 2);
      const keep = (await pool.query("SELECT status, reachable, reused_from, result FROM task WHERE job_id=$1 AND idx=0", [second.job.id])).rows[0];
      assert.equal(keep.status, "done");
      assert.equal(keep.reachable, "safe");
      assert.ok(keep.reused_from);
      assert.equal(keep.result.is_reachable, "safe");
      assert.equal(await used(), before);

      // Without reuseDays every address is checked again.
      const third = await service.createJob({ userId: "test-user", kind: "bulk", name: "Third", contacts: [{ email: "keep@example.com" }] });
      assert.equal(third.reused, 0);
      assert.equal(third.queued, 1);
      await service.cancelJob(second.job.id, "test-user");
      await service.cancelJob(third.job.id, "test-user");

      // A list whose every address is reused finishes at once; a re-check clears the copied date.
      const all = await service.createJob({ userId: "test-user", kind: "bulk", name: "All", reuseDays: 30, contacts: [{ email: "keep@example.com" }] });
      assert.equal(all.job.status, "done");
      assert.equal(await service.recheckJob(all.job.id, "test-user", ["safe"]), 1);
      assert.equal((await pool.query("SELECT reused_from FROM task WHERE job_id=$1", [all.job.id])).rows[0].reused_from, null);
      await service.cancelJob(all.job.id, "test-user");
    });

    await t.test("deleting refuses lists still being checked and removes finished ones with their results", async () => {
      await reset();
      const service = jobs(pool);
      const running = await submit(service, 1);
      await assert.rejects(service.deleteJobs([running.job.id], "test-user"), e => e.status === 409);
      await service.cancelJob(running.job.id, "test-user");
      await assert.rejects(service.deleteJobs([running.job.id], "someone-else"), e => e.status === 404);
      assert.equal(await service.deleteJobs([running.job.id], "test-user"), 1);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM task WHERE job_id=$1", [running.job.id])).rows[0].n, 0);
    });

    await t.test("rechecks enforce the owner's pending limit atomically and preserve prior usage", async () => {
      await reset(async () => response(200, { is_reachable: "unknown" }));
      const service = jobs(pool, { MAX_PENDING_PER_USER: "1" });
      const original = await submit(service, 1);
      await h.api.verify(await h.api.claim());
      const waiting = await submit(service, 1);
      await assert.rejects(service.recheckJob(original.job.id, "test-user"), e => e.status === 429);
      const saved = (await pool.query("SELECT status,reachable,result FROM task WHERE job_id=$1", [original.job.id])).rows[0];
      assert.equal(saved.status, "done");
      assert.equal(saved.reachable, "unknown");
      assert.equal(saved.result.is_reachable, "unknown");
      assert.equal(await used(), 1);
      await service.cancelJob(waiting.job.id, "test-user");
      assert.equal(await service.recheckJob(original.job.id, "test-user"), 1);
      assert.equal(await pending(), 1);
      assert.equal(await used(), 1);
      await h.api.verify(await h.api.claim());
      assert.equal(await used(), 2);
    });

    await t.test("unknown results are grouped by cause and domain", async () => {
      await reset();
      const jobId = await addJob(5);
      const timeout = { is_reachable: "unknown", smtp: { error: { type: "Timeout", message: { secs: 30 } } } };
      const results = [timeout, timeout, timeout, { is_reachable: "unknown", error: "engine said no: details 1" }, { is_reachable: "unknown", error: "engine said no: details 2" }];
      for (let i = 0; i < 5; i++) await pool.query(
        "UPDATE task SET status='done', reachable='unknown', result=$2, finished_at=now(), email=$3 WHERE job_id=$1 AND idx=$4",
        [jobId, results[i], i === 1 ? "b@slow.example" : `p${i}@example.com`, i]);
      const report = JSON.parse(JSON.stringify(await stats(pool).unknownReasons(7)));
      assert.equal(report.total, 5);
      assert.deepEqual(report.reasons.map(r => [r.reason, r.n]), [
        ["The mail server did not answer in time. Try again later.", 3],
        ["The check could not finish:…", 2],
      ]);
      assert.deepEqual(report.reasons[0].domains.map(d => d.domain).sort(), ["example.com", "slow.example"]);
    });

    await t.test("bounce reports are compared with the latest verdict for each address", async () => {
      await reset();
      const jobId = await addJob(3);
      const verdicts = ["safe", "invalid", "risky"];
      for (let i = 0; i < 3; i++) await pool.query(
        "UPDATE task SET status='done', reachable=$2, finished_at=now() - make_interval(mins => $3) WHERE job_id=$1 AND idx=$4",
        [jobId, verdicts[i], 10, i]);
      // A later check of person0 replaced its verdict.
      const later = await addJob(1);
      await pool.query("UPDATE task SET status='done', reachable='unknown', finished_at=now(), email='Person0@Example.com' WHERE job_id=$1", [later]);
      const f = feedback(pool);
      const saved = await f.recordDeliveryReports("test-user", ["<person0@example.com>", "person1@example.com", "PERSON1@example.com", "never@checked.example", "not an email"], "bounced");
      assert.deepEqual(JSON.parse(JSON.stringify(saved)), { saved: 3, matched: 2, ignored: 2 });
      assert.deepEqual(JSON.parse(JSON.stringify(await f.recordDeliveryReports("test-user", ["person2@example.com"], "delivered"))), { saved: 1, matched: 1, ignored: 0 });
      // Reporting again replaces the earlier outcome.
      await f.recordDeliveryReports("test-user", ["person1@example.com"], "delivered");
      const rows = JSON.parse(JSON.stringify(await f.deliveryAccuracy(null)));
      assert.deepEqual(rows, [
        { verdict: "safe", bounced: 0, delivered: 0 },
        { verdict: "risky", bounced: 0, delivered: 1 },
        { verdict: "invalid", bounced: 0, delivered: 1 },
        { verdict: "unknown", bounced: 1, delivered: 0 },
        { verdict: "unchecked", bounced: 1, delivered: 0 },
      ]);
      assert.deepEqual(JSON.parse(JSON.stringify(await f.deliveryAccuracy("someone-else"))).every(r => !r.bounced && !r.delivered), true);
    });

    await t.test("a recheck queues only the chosen results", async () => {
      await reset();
      await pool.query('UPDATE "user" SET daily_cap=10');
      const service = jobs(pool);
      const created = await submit(service, 4);
      for (let i = 0; i < 4; i++) await h.api.verify(await h.api.claim());
      await pool.query(`UPDATE task SET reachable = (ARRAY['safe','risky','invalid','unknown'])[idx + 1] WHERE job_id=$1`, [created.job.id]);
      await assert.rejects(service.recheckJob(created.job.id, "test-user", []), e => e.status === 400);
      assert.equal(await service.recheckJob(created.job.id, "test-user", ["risky", "invalid"]), 2);
      const { rows } = await pool.query("SELECT status, reachable FROM task WHERE job_id=$1 ORDER BY idx", [created.job.id]);
      assert.deepEqual(rows.map(r => r.status), ["done", "queued", "queued", "done"]);
      assert.deepEqual(rows.map(r => r.reachable), ["safe", null, null, "unknown"]);
      for (let i = 0; i < 2; i++) await h.api.verify(await h.api.claim());
      assert.equal(await service.recheckJob(created.job.id, "test-user", ["safe", "risky", "invalid", "unknown", "failed"]), 4);
    });

    await t.test("cancellation and a concurrent failed check leave no work queued and refund once", async () => {
      await reset();
      const service = jobs(pool);
      const jobId = await addJob(2);
      const running = await h.api.claim();
      await Promise.all([service.cancelJob(jobId, "test-user"), h.api.putBack(running, true)]);
      await h.api.putBack(running, true);
      assert.equal(await pending(), 0);
      assert.equal(await used(), 0);
      assert.equal(await h.api.claim(), null);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM task WHERE status='cancelled'")).rows[0].n, 2);
      await assert.rejects(service.recheckJob(jobId, "test-user"), e => e.status === 409);
    });

    await t.test("successful in-flight checks can finish after cancellation without restarting the job", async () => {
      await reset();
      const jobId = await addJob(2);
      const running = await h.api.claim();
      await jobs(pool).cancelJob(jobId, "test-user");
      await h.api.verify(running);
      assert.equal(await used(), 1);
      assert.equal(await pending(), 0);
      assert.equal((await pool.query("SELECT status FROM task WHERE id=$1", [running.id])).rows[0].status, "done");
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [jobId])).rows[0].status, "cancelled");
    });

    await t.test("final failed attempts after cancellation are cancelled and refunded", async () => {
      await reset(async () => response(400, "invalid request"));
      const jobId = await addJob();
      await pool.query("UPDATE task SET attempts=2 WHERE job_id=$1", [jobId]);
      const running = await h.api.claim();
      await jobs(pool).cancelJob(jobId, "test-user");
      await h.api.verify(running);
      assert.equal(await used(), 0);
      assert.equal((await pool.query("SELECT status FROM task WHERE id=$1", [running.id])).rows[0].status, "cancelled");
    });

    await t.test("restart recovery cancels abandoned and legacy queued work under cancelled jobs", async () => {
      await reset();
      const jobId = await addJob(2);
      await h.api.claim();
      // Simulate a legacy cancellation that left both running and queued tasks behind.
      await pool.query("UPDATE job SET status='cancelled' WHERE id=$1", [jobId]);
      assert.equal(await h.api.claim(), null);
      assert.equal(await h.api.requeueOrphans(0), 2);
      assert.equal(await h.api.requeueOrphans(0), 0);
      assert.equal(await used(), 0);
      assert.equal(await pending(), 0);
    });

    await t.test("claims skip jobs locked by a cancellation transaction without charging usage", async () => {
      await reset();
      const jobId = await addJob();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT id FROM job WHERE id=$1 FOR UPDATE", [jobId]);
        assert.equal(await h.api.claim(), null);
        assert.equal(await used(), 0);
      } finally { await client.query("ROLLBACK"); client.release(); }
      await jobs(pool).cancelJob(jobId, "test-user");
      assert.equal(await h.api.claim(), null);
    });

    await t.test("failed job finalization rolls back the task result and is recovered without restart", async () => {
      await reset();
      const jobId = await addJob();
      const task = await h.api.claim();
      assert.equal(await used(), 1);
      await pool.query([
        "CREATE FUNCTION fail_completion() RETURNS trigger LANGUAGE plpgsql AS $$",
        "BEGIN IF NEW.status = 'done' THEN RAISE EXCEPTION 'injected completion failure'; END IF; RETURN NEW; END $$;",
        "CREATE TRIGGER fail_completion BEFORE UPDATE ON job FOR EACH ROW EXECUTE FUNCTION fail_completion();",
      ].join("\n"));
      await assert.rejects(h.api.verify(task), /injected completion failure/);
      assert.equal((await pool.query("SELECT status FROM task WHERE id=$1", [task.id])).rows[0].status, "running");
      await pool.query("DROP TRIGGER fail_completion ON job; DROP FUNCTION fail_completion()");
      assert.equal(await h.api.requeueOrphans(0), 1);
      assert.equal(await used(), 0);
      await h.api.verify(await h.api.claim());
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [jobId])).rows[0].status, "done");
      assert.equal(await used(), 1);
    });

    await t.test("repair completes old unfinished jobs and preserves cancelled jobs", async () => {
      await reset();
      const ready = await addJob(1, "running");
      const cancelled = await addJob(1, "cancelled");
      await pool.query("UPDATE task SET status='done'");
      await h.api.finishReadyJobs();
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [ready])).rows[0].status, "done");
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [cancelled])).rows[0].status, "cancelled");
    });

    await t.test("concurrent final tasks complete the job and retain both charges", async () => {
      await reset();
      const jobId = await addJob(2);
      const first = await h.api.claim(), second = await h.api.claim();
      await Promise.all([h.api.verify(first), h.api.verify(second)]);
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [jobId])).rows[0].status, "done");
      assert.equal(await used(), 2);
    });

    await t.test("rechecking unknown preserves prior usage and enforces the daily cap", async () => {
      await reset(async () => response(200, { is_reachable: "unknown" }));
      await addJob();
      const first = await h.api.claim();
      await h.api.verify(first);
      await pool.query("UPDATE task SET status='queued', started_at=NULL, finished_at=NULL, result=NULL, reachable=NULL, attempts=0");
      await pool.query("UPDATE job SET status='queued', finished_at=NULL");
      assert.equal(await used(), 1);
      await h.api.verify(await h.api.claim());
      assert.equal(await used(), 2);
      await addJob();
      assert.equal(await h.api.claim(), null);
    });

    await t.test("engine outages preserve the task and its retry allowance until recovery", async () => {
      let online = false;
      await reset(async url => !online ? response(503, "unavailable")
        : response(200, url.endsWith("/health") ? { status: "ok" }
          : url.endsWith("/v1/usage") ? {} : { is_reachable: "safe" }));
      const jobId = await addJob();
      for (let i = 0; i < 5; i++) {
        await h.api.verify(await h.api.claim());
        assert.equal(await used(), 0);
        const { rows: [task] } = await pool.query("SELECT status, reachable, attempts, started_at FROM task WHERE job_id=$1", [jobId]);
        assert.deepEqual(task, { status: "queued", reachable: null, attempts: 0, started_at: null });
      }
      online = true;
      h.advance(30_000);
      await h.api.pump();
      // pump launches verification in the background; wait for its entire chain,
      // including gaps between database promises, before asserting completion.
      for (let i = 0; i < 200 && h.api.inFlight.size; i++) await new Promise(r => setTimeout(r, 10));
      assert.equal(h.api.inFlight.size, 0);
      await h.flush();
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [jobId])).rows[0].status, "done");
      assert.equal((await pool.query("SELECT reachable FROM task WHERE job_id=$1", [jobId])).rows[0].reachable, "safe");
      assert.equal(await used(), 1);
    });

    await t.test("rejected requests still have a bounded retry count and are refunded", async () => {
      await reset(async () => response(400, "invalid request"));
      const jobId = await addJob();
      for (let i = 0; i < 3; i++) {
        await h.api.verify(await h.api.claim());
        assert.equal(await used(), 0);
      }
      const { rows: [task] } = await pool.query("SELECT status, reachable, attempts FROM task WHERE job_id=$1", [jobId]);
      assert.deepEqual(task, { status: "failed", reachable: null, attempts: 3 });
      assert.equal((await pool.query("SELECT status FROM job WHERE id=$1", [jobId])).rows[0].status, "done");
    });

    await t.test("orphan sweep excludes live tasks and refunds abandoned work only once", async () => {
      await reset();
      await addJob(2);
      const live = await h.api.claim(), abandoned = await h.api.claim();
      h.api.inFlight.add(live.id);
      assert.equal(await h.api.requeueOrphans(0), 1);
      assert.equal(await h.api.requeueOrphans(0), 0);
      assert.equal(await used(), 1);
      assert.equal((await pool.query("SELECT status FROM task WHERE id=$1", [abandoned.id])).rows[0].status, "queued");
      h.api.inFlight.delete(live.id);
    });

    await t.test("backfill respects the local day, is repeatable and never lowers usage", async () => {
      await reset();
      const jobId = await addJob(2);
      await pool.query("UPDATE task SET status='done', started_at='2026-09-23T20:00:00Z' WHERE job_id=$1", [jobId]);
      const client = await pool.connect();
      try {
        await client.query("SET TIME ZONE 'Asia/Kolkata'");
        const sql = fs.readFileSync(path.join(root, "drizzle/0003_backfill_daily_usage.sql"), "utf8");
        await client.query(sql);
        assert.deepEqual((await client.query("SELECT day::text, used FROM daily_usage")).rows,
          [{ day: "2026-09-24", used: 2 }]);
        await client.query(sql);
        assert.equal(await used(), 2);
        await client.query("UPDATE daily_usage SET used=8");
        await client.query(sql);
        assert.equal(await used(), 8);
      } finally { client.release(); }
    });

    await t.test("stopping a real lock waiter leaves active tasks and usage untouched", async () => {
      await reset();
      await addJob();
      const task = await h.api.claim();
      const standby = dispatcher({ pool });
      try {
        void standby.api.acquireSingleInstanceLock();
        for (let i = 0; i < 100 && !standby.timers.length; i++) await new Promise(r => setTimeout(r, 10));
        assert.equal(standby.timers[0].ms, 30_000);
        await standby.signals.SIGTERM();
        assert.equal((await pool.query("SELECT status FROM task WHERE id=$1", [task.id])).rows[0].status, "running");
        assert.equal(await used(), 1);
      } finally { await standby.close(); }
    });

    await t.test("migration runner refuses to run while the dispatcher owns its lock", async () => {
      const result = await runMigrations(url.toString());
      assert.equal(result.code, 1);
      assert.match(result.output, /Stop all dispatchers/);
    });

    await h.close(); h = null;
    await pool.end(); pool = null;
    // Use a fresh temporary database for the actual migration runner and upgrade replay.
    await admin.query('DROP DATABASE "' + name + '"');
    await admin.query('CREATE DATABASE "' + name + '"');
    await t.test("fresh install and an existing 0002 installation both migrate successfully", async () => {
      let result = await runMigrations(url.toString());
      assert.equal(result.code, 0, result.output);
      pool = new Pool({ connectionString: url.toString() });
      const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
      const backfill = journal.entries.find(e => e.tag === "0003_backfill_daily_usage");
      await pool.query("DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= $1", [backfill.when]);
      await pool.query("DROP INDEX task_pending_user_idx");
      await pool.query("DROP TRIGGER user_super_admin_guard ON \"user\"; DROP TRIGGER user_super_admin_truncate ON \"user\"; DROP FUNCTION maintain_super_admin_guard(); DROP FUNCTION prevent_super_admin_truncate(); DROP TABLE admin_guard");
      // Also undo 0006, 0008 and 0010, which can't run twice (0007 and 0009 can).
      await pool.query("ALTER TABLE task DROP COLUMN retry_at, DROP COLUMN source_row; DROP TABLE google_connection; ALTER TABLE job DROP COLUMN sheet, DROP COLUMN sheet_synced_at; DROP TABLE delivery_report");
      await pool.query('INSERT INTO "user" (id,name,email,updated_at) VALUES ($1,$1,$2,now())', ["test-user", "test@example.com"]);
      const jobId = await addJob();
      await pool.query("UPDATE task SET status='done',started_at='2026-09-23T20:00:00Z' WHERE job_id=$1", [jobId]);
      result = await runMigrations(url.toString());
      assert.equal(result.code, 0, result.output);
      assert.deepEqual((await pool.query("SELECT day::text,used FROM daily_usage")).rows, [{ day: "2026-09-24", used: 1 }]);
      result = await runMigrations(url.toString());
      assert.equal(result.code, 0, result.output);
      assert.equal(await used(), 1);
      await pool.query("UPDATE \"user\" SET role='super_admin',email_verified=true WHERE id='test-user'");
      const diagnostic = await runMigrations(url.toString(), "scripts/diagnose-deployment.ts");
      assert.equal(diagnostic.code, 0, diagnostic.output);
      const report = JSON.parse(diagnostic.output.split("\nRead-only check complete.")[0]);
      assert.equal(report.pendingIndexPresent, true);
      assert.deepEqual(report.superAdminGuard, { initialized: true, active_count: 1 });
      assert.ok(report.migrations.every(m => m.applied));
      assert.equal(report.queue.cancelled_job_queued, 0);
      assert.equal(report.databaseTarget.length, 16);
      assert.equal(await used(), 1);
      assert.ok(!diagnostic.output.includes(url.toString()));
    });
  } finally {
    if (h) await h.close();
    if (pool) await pool.end();
    // Only the random database created above is removed.
    await admin.query('DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)');
    await admin.end();
  }
});
