/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { require: requireTs } = require("tsx/cjs/api");
const { contactsFromCsv, contactsFromTable, emailsFromText, parseCsv } = requireTs("../src/lib/csv.ts", __filename);
const { bulkSummary } = requireTs("../src/lib/bulk-summary.ts", __filename);
const { reasonFor, rowStatus } = requireTs("../src/lib/results.ts", __filename);
const { dispatcher, response } = require("./dispatcher-support.cjs");

test("CSV keeps duplicate records and each row's original contact data", () => {
  const list = contactsFromCsv('Email,Name\nperson@example.com,First\n PERSON@EXAMPLE.COM ,Second\n,Blank\nperson+sales@example.com,Alias');
  assert.equal(list.duplicates, 1);
  assert.equal(list.blank, 1);
  assert.deepEqual(list.contacts.map(row => row.contact.Name), ["First", "Second", "Alias"]);
  assert.equal(list.contacts.length, 3);
  assert.equal(list.contacts[1].email, "PERSON@EXAMPLE.COM");
});

test("a chosen email column replaces the guess; the other column stays with the contact", () => {
  const table = parseCsv("Work,Personal,Name\na@corp.com,a@home.com,Ann\nb@corp.com,b@home.com,Ben\n,c@home.com,Cy");
  const guessed = contactsFromTable(table);
  assert.equal(guessed.emailColumn, "Personal");
  assert.deepEqual(guessed.hits, [2, 3, 0]);
  assert.deepEqual(guessed.header, ["Work", "Personal", "Name"]);
  const chosen = contactsFromTable(table, 0);
  assert.equal(chosen.emailColumn, "Work");
  assert.equal(chosen.emailColumnIndex, 0);
  assert.deepEqual(chosen.contacts.map((c) => c.email), ["a@corp.com", "b@corp.com"]);
  assert.equal(chosen.blank, 1);
  assert.equal(chosen.contacts[0].contact.Personal, "a@home.com");
  // A column with no addresses can't be the email column.
  assert.equal(contactsFromTable(table, 2).emailColumn, "Personal");
});

test("pasted duplicates are retained while dot and plus addresses remain distinct", () => {
  const list = emailsFromText("person@example.com PERSON@example.com person+tag@example.com per.son@example.com");
  assert.equal(list.contacts.length, 4);
  assert.equal(list.duplicates, 1);
});

test("10,000 uploaded rows show 9,650 unique and 350 duplicates", () => {
  const addresses = Array.from({ length: 9650 }, (_, i) => `lead${i}@example.com`);
  const list = emailsFromText([...addresses, ...addresses.slice(0, 350)].join("\n"));
  assert.equal(list.contacts.length, 10000);
  assert.equal(list.duplicates, 350);
  const summary = bulkSummary({ safe: 4000, invalid: 1000, queued: 4650, duplicate: list.duplicates });
  assert.equal(summary.total, 10000);
  assert.equal(summary.unique, 9650);
  assert.equal(summary.verified, 5000);
  assert.equal(summary.pending, 4650);
  assert.ok(Math.abs(summary.percent - 51.81347150259068) < 0.000001);
});

test("stopping unfinished work preserves progress and partitions every unique row", () => {
  const summary = bulkSummary({ safe: 2, unknown: 1, failed: 1, skipped: 1, cancelled: 4, running: 1, duplicate: 3 });
  assert.equal(summary.total, 13);
  assert.equal(summary.unique, 10);
  assert.equal(summary.verified, 3);
  assert.equal(summary.failed, 1);
  assert.equal(summary.inProgress, 1);
  assert.equal(summary.stopped, 4);
  assert.equal(summary.percent, 50);
  assert.equal(summary.unique, summary.verified + summary.pending + summary.inProgress + summary.failed + summary.stopped + summary.skipped);
  assert.equal(bulkSummary({}).percent, 0);
  assert.equal(bulkSummary({ duplicate: 3 }).percent, 0);
});

test("duplicate, failure, and stopped rows are distinct from mailbox verdicts", () => {
  for (const status of ["duplicate", "failed", "cancelled"]) assert.equal(rowStatus(status, null), status);
  assert.equal(rowStatus("done", "invalid"), "invalid");
  assert.equal(rowStatus("done", "unknown"), "unknown");
  assert.match(reasonFor("duplicate", null), /Only the first occurrence/);
  assert.match(reasonFor("failed", null), /No check used/);
  assert.match(reasonFor("cancelled", null), /Stopped/);
});

const claimed = { id: 1, job_id: "job", user_id: "user", email: "a@example.com", attempts: 1, day: "2026-09-29" };
test("a retry during Pause remains pending and preserves its retry delay", async () => {
  const h = dispatcher({ query: async sql => ({
    rows: sql.includes("SELECT status FROM job") ? [{ status: "paused" }] : [], rowCount: 1,
  }) });
  await h.api.putBack(claimed, true, 600000);
  const retry = h.calls.find(call => call.sql.includes("attempts = greatest"));
  assert.equal(retry.args[2], false);
  assert.equal(retry.args[3], 600000);
  assert.ok(h.calls.some(call => call.sql.includes("UPDATE daily_usage")));
});

test("a completed check during Pause retains its actual verdict", async () => {
  const h = dispatcher({
    query: async sql => ({ rows: sql.includes("SELECT status FROM job") ? [{ status: "paused" }] : [], rowCount: 1 }),
    fetch: async () => response(200, { is_reachable: "safe" }),
  });
  await h.api.verify(claimed);
  assert.equal(h.calls.find(call => call.sql.includes("UPDATE task SET status = 'done'")).args[1], "safe");
  assert.equal(h.calls.some(call => call.sql.includes("UPDATE daily_usage")), false);
});
