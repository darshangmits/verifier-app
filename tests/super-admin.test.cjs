/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { Client, Pool } = require("pg");
const { accounts, jobs } = require("./jobs-support.cjs");
const { root } = require("./dispatcher-support.cjs");

function bootstrap(url, email) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/bootstrap-super-admin.ts", email], {
      cwd: root, windowsHide: true, env: { ...process.env, DATABASE_URL: url },
    });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.on("error", reject);
    child.on("exit", code => resolve({ code, output }));
  });
}

test("Super Admin permissions and PostgreSQL owner invariant", { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const database = "verifier_roles_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = "/" + database;
  let pool;
  try {
    await admin.query('CREATE DATABASE "' + database + '"');
    pool = new Pool({ connectionString: url.toString(), max: 10 });
    const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
    for (const entry of journal.entries) await pool.query(fs.readFileSync(path.join(root, "drizzle", entry.tag + ".sql"), "utf8"));
    const service = accounts(pool);
    const queue = jobs(pool);
    const insert = async (id, role = "user", verified = true) => pool.query(
      'INSERT INTO "user" (id,name,email,role,email_verified,updated_at) VALUES ($1,$1,$2,$3,$4,now())',
      [id, id + "@example.com", role, verified]);
    const person = async id => (await pool.query('SELECT * FROM "user" WHERE id=$1', [id])).rows[0];
    const reset = async () => {
      await pool.query("UPDATE \"user\" SET role='super_admin', banned=false, email_verified=true WHERE id='owner'");
      await pool.query("UPDATE \"user\" SET role='user' WHERE id <> 'owner'");
      await pool.query("DELETE FROM \"user\" WHERE id <> 'owner'");
      await pool.query("DELETE FROM job; DELETE FROM activity; DELETE FROM session");
      await insert("manager", "admin"); await insert("other-admin", "admin"); await insert("regular");
    };
    const expectDenied = promise => assert.rejects(promise, e => e.status === 403);

    await t.test("bootstrap requires an existing verified owner and cannot promote a second account", async () => {
      await insert("owner", "admin", false);
      await insert("regular");
      await assert.rejects(service.manageAccount("owner", "regular", { kind: "cap", cap: 12 }));
      assert.equal((await bootstrap(url.toString(), "owner@example.com")).code, 1);
      await pool.query("UPDATE \"user\" SET email_verified=true WHERE id='owner'");
      await assert.rejects(service.manageAccount("owner", "regular", { kind: "cap", cap: 12 }), e => e.status === 409);
      const result = await bootstrap(url.toString(), "owner@example.com");
      assert.equal(result.code, 0, result.output);
      assert.equal((await person("owner")).role, "super_admin");
      assert.deepEqual((await pool.query("SELECT active_count,initialized FROM admin_guard")).rows, [{ active_count: 1, initialized: true }]);
      assert.equal((await bootstrap(url.toString(), "owner@example.com")).code, 0);
      assert.equal((await bootstrap(url.toString(), "regular@example.com")).code, 1);
    });

    await t.test("Admins cannot change protected roles, caps, access or accounts", async () => {
      await reset();
      for (const target of ["owner", "other-admin", "manager"]) {
        for (const change of [{ kind: "cap", cap: 1 }, { kind: "role", role: "user" },
          { kind: "suspend", suspended: true }, { kind: "delete" }]) {
          await expectDenied(service.manageAccount("manager", target, change));
        }
      }
      await expectDenied(service.manageAccount("manager", "regular", { kind: "role", role: "admin" }));
      await expectDenied(service.manageAccount("manager", "regular", { kind: "role", role: "super_admin" }));
      assert.equal((await person("owner")).role, "super_admin");
      assert.equal((await person("owner")).daily_cap, 2000);
    });

    await t.test("Admins manage normal users; access changes revoke sessions and record an audit event", async () => {
      await reset();
      await pool.query("INSERT INTO session (id,token,expires_at,updated_at,user_id) VALUES ('test-session','test-token',now()+interval '1 day',now(),'regular')");
      await service.manageAccount("manager", "regular", { kind: "cap", cap: 25 });
      assert.equal((await person("regular")).daily_cap, 25);
      await service.manageAccount("manager", "regular", { kind: "suspend", suspended: true });
      assert.equal((await person("regular")).banned, true);
      assert.equal((await pool.query("SELECT * FROM session")).rowCount, 0);
      await service.manageAccount("manager", "regular", { kind: "suspend", suspended: false });
      await service.manageAccount("manager", "regular", { kind: "delete" });
      assert.equal(await person("regular"), undefined);
      assert.equal((await pool.query("SELECT * FROM activity WHERE type='admin_delete_user' AND user_id='manager'")).rowCount, 1);
    });

    await t.test("Super Admin manages Admin accounts and grants roles without trusting submitted types", async () => {
      await reset();
      await service.manageAccount("owner", "manager", { kind: "cap", cap: 42 });
      await service.manageAccount("owner", "manager", { kind: "suspend", suspended: true });
      await service.manageAccount("owner", "manager", { kind: "suspend", suspended: false });
      await service.manageAccount("owner", "manager", { kind: "role", role: "user" });
      await expectDenied(service.manageAccount("manager", "regular", { kind: "cap", cap: 1 }));
      await service.manageAccount("owner", "manager", { kind: "role", role: "admin" });
      await service.manageAccount("owner", "regular", { kind: "role", role: "super_admin" });
      assert.equal((await person("regular")).role, "super_admin");
      await assert.rejects(service.manageAccount("owner", "manager", { kind: "role", role: ["super_admin"] }), e => e.status === 400);
      await assert.rejects(service.manageAccount("owner", "manager", { kind: "role", role: "admin,super_admin" }), e => e.status === 400);
      await service.manageAccount("owner", "other-admin", { kind: "delete" });
      assert.equal(await person("other-admin"), undefined);
      await expectDenied(service.manageAccount("owner", "owner", { kind: "delete" }));
    });

    await t.test("database rejects deleting, downgrading, suspending or unverifying the last owner", async () => {
      await reset();
      for (const sql of ["DELETE FROM \"user\" WHERE id='owner'", "UPDATE \"user\" SET role='admin' WHERE id='owner'",
        "UPDATE \"user\" SET banned=true WHERE id='owner'", "UPDATE \"user\" SET email_verified=false WHERE id='owner'"]) {
        await assert.rejects(pool.query(sql), e => e.constraint === "admin_guard_active_required");
      }
      await assert.rejects(pool.query('TRUNCATE "user" CASCADE'), /Cannot truncate/);
      assert.equal((await person("owner")).role, "super_admin");
    });

    await t.test("concurrent database demotions cannot remove both Super Admins", async () => {
      await reset();
      await service.manageAccount("owner", "regular", { kind: "role", role: "super_admin" });
      const results = await Promise.allSettled([
        pool.query("UPDATE \"user\" SET role='user' WHERE id='owner'"),
        pool.query("UPDATE \"user\" SET role='user' WHERE id='regular'"),
      ]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.equal((await pool.query("SELECT active_count FROM admin_guard")).rows[0].active_count, 1);
    });

    await t.test("concurrent privilege changes re-read the actor's current role", async () => {
      await reset();
      await service.manageAccount("owner", "regular", { kind: "role", role: "super_admin" });
      const results = await Promise.allSettled([
        service.manageAccount("owner", "regular", { kind: "role", role: "user" }),
        service.manageAccount("regular", "owner", { kind: "role", role: "user" }),
      ]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(results.find(r => r.status === "rejected").reason.status, 403);
      assert.equal((await pool.query("SELECT active_count FROM admin_guard")).rows[0].active_count, 1);
    });

    await t.test("Admin cannot alter a Super Admin's or another Admin's jobs", async () => {
      await reset();
      for (const target of ["owner", "other-admin"]) {
        const result = await queue.createJob({ userId: target, kind: "single", name: "Protected", contacts: [{ email: "person@example.com" }] });
        await expectDenied(queue.cancelJob(result.job.id, "manager"));
        await pool.query("UPDATE task SET status='done',reachable='unknown' WHERE job_id=$1", [result.job.id]);
        await pool.query("UPDATE job SET status='done' WHERE id=$1", [result.job.id]);
        await expectDenied(queue.recheckJob(result.job.id, "manager"));
        assert.ok(await queue.findJob(result.job.id, { id: "owner", role: "super_admin" }));
      }
    });

    await t.test("deletion refuses active checks and then cascades saved jobs and results", async () => {
      await reset();
      const result = await queue.createJob({ userId: "regular", kind: "single", name: "Work", contacts: [{ email: "person@example.com" }] });
      await pool.query("UPDATE task SET status='running' WHERE job_id=$1", [result.job.id]);
      await assert.rejects(service.manageAccount("manager", "regular", { kind: "delete" }), e => e.status === 409);
      await pool.query("UPDATE task SET status='done' WHERE job_id=$1", [result.job.id]);
      await service.manageAccount("manager", "regular", { kind: "delete" });
      assert.equal((await pool.query("SELECT * FROM task WHERE job_id=$1", [result.job.id])).rowCount, 0);
      assert.equal((await pool.query("SELECT * FROM job WHERE id=$1", [result.job.id])).rowCount, 0);
    });
  } finally {
    if (pool) await pool.end();
    await admin.query('DROP DATABASE IF EXISTS "' + database + '" WITH (FORCE)');
    await admin.end();
  }
});
