/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { require: requireTs } = require("tsx/cjs/api");
const { seal, open } = requireTs("../src/lib/secret-box.ts", __filename);
const { a1, columnName, rangeStart } = requireTs("../src/lib/google-api.ts", __filename);
const { placeRows, resultCells, resultColumn, formatTime, RESULT_HEADERS } = requireTs("../src/lib/sheet-sync.ts", __filename);
const { contactsFromTable, contactsFromCsv } = requireTs("../src/lib/csv.ts", __filename);
const { parseStateCookie, safeReturnPath, stateCookieValue } = requireTs("../src/lib/google-oauth.ts", __filename);
const { createSheetSync } = requireTs("../dispatcher/sheets.ts", __filename);

const SECRET = "test-secret-that-is-long-enough";

test("refresh tokens are encrypted and tamper-evident", () => {
  const sealed = seal("1//refresh-token", SECRET);
  assert.notEqual(sealed, "1//refresh-token");
  assert.equal(open(sealed, SECRET), "1//refresh-token");
  assert.throws(() => open(sealed, "another-secret-long-enough"));
  const parts = sealed.split(".");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => open(parts.join("."), SECRET));
  assert.throws(() => seal("x", ""), /BETTER_AUTH_SECRET/);
});

test("A1 notation helpers", () => {
  assert.deepEqual([0, 25, 26, 51, 701, 702].map(columnName), ["A", "Z", "AA", "AZ", "ZZ", "AAA"]);
  assert.equal(a1("Leads", 2, 0, 4, 0), "'Leads'!C1:E1");
  assert.equal(a1("Bob's list", 0, 0), "'Bob''s list'!A1:A");
  assert.deepEqual(rangeStart("'My tab'!B3:D9"), { row: 2, column: 1 });
  assert.deepEqual(rangeStart("Sheet1!A1:Z1000"), { row: 0, column: 0 });
  assert.deepEqual(rangeStart("'a!b'!AA10:AB12"), { row: 9, column: 26 });
});

test("sheet tables keep each contact's row, skipping empty rows", () => {
  const table = [[], ["", "", ""], ["", "Email", "Name"], ["", "a@x.com", "Ann"], [], ["", "b@x.com", "Bo"], ["", "", "no email"]];
  const list = contactsFromTable(table);
  assert.equal(list.emailColumnIndex, 1);
  assert.equal(list.headerRow, 2);
  assert.equal(list.width, 3);
  assert.deepEqual(list.contacts.map((c) => [c.email, c.row]), [["a@x.com", 3], ["b@x.com", 5]]);
  assert.equal(list.blank, 1);
  assert.deepEqual(list.columns, ["Name"]);
  // CSV parsing is unchanged.
  const csv = contactsFromCsv("email,name\na@x.com,Ann\n\nb@x.com,Bo\n");
  assert.deepEqual(csv.contacts.map((c) => c.email), ["a@x.com", "b@x.com"]);
  assert.equal(csv.headerRow, 0);
  assert.equal(contactsFromTable([[], [""]]), null);
});

test("results follow their email when rows move", () => {
  const cells = ["Email", "new@x.com", "a@x.com", "A@X.com", "b@x.com"];
  const { rows, missing } = placeRows([
    { id: 1, email: "a@x.com", sourceRow: 1 }, // a row was inserted above: now at 2
    { id: 2, email: "a@x.com", sourceRow: 2 }, // its duplicate moved to 3
    { id: 3, email: "b@x.com", sourceRow: 4 }, // unchanged
    { id: 4, email: "gone@x.com", sourceRow: 5 }, // deleted
  ], cells);
  assert.equal(rows.get(3), 4);
  assert.deepEqual(new Set([rows.get(1), rows.get(2)]), new Set([2, 3]));
  assert.equal(rows.has(4), false);
  assert.equal(missing, 1);
});

test("result columns reuse our header wherever it is", () => {
  assert.deepEqual(resultColumn(["Email", "Name"], null, 2), { column: 2, writeHeader: true });
  assert.deepEqual(resultColumn(["Verification status", "Email"], 5, 2), { column: 0, writeHeader: false });
  assert.deepEqual(resultColumn(["Email", "Name", "", "", "Notes"], 2, 2), { column: 5, writeHeader: true });
  assert.deepEqual(resultColumn(null, null, 3), { column: 3, writeHeader: false });
  assert.deepEqual(resultColumn(null, 7, 3), { column: 7, writeHeader: false });
});

test("result cells", () => {
  const at = new Date("2026-09-29T08:35:00Z");
  assert.equal(formatTime(at, "Asia/Kolkata"), "2026-09-29 14:05");
  const safe = resultCells({ status: "done", reachable: "safe", result: { smtp: { is_deliverable: true } }, skipReason: null, finishedAt: at }, "UTC");
  assert.deepEqual(safe, ["Safe", "SMTP check passed; delivery is not guaranteed.", "2026-09-29 08:35"]);
  const dup = resultCells({ status: "duplicate", reachable: null, result: null, skipReason: null, finishedAt: null }, "UTC");
  assert.equal(dup[0], "Duplicate");
  assert.equal(dup[2], "");
});

test("OAuth state cookie only returns to known pages", () => {
  const value = stateCookieValue("st.ate", "user-1", "/dashboard/bulk");
  assert.deepEqual(parseStateCookie(value), { state: "st.ate", userId: "user-1", returnTo: "/dashboard/bulk" });
  assert.equal(parseStateCookie(stateCookieValue("s", "u", "https://evil.example")).returnTo, "/dashboard/account");
  assert.equal(safeReturnPath("//evil.example"), "/dashboard/account");
  assert.equal(parseStateCookie("%E0%A4%A"), null);
  assert.equal(parseStateCookie(undefined), null);
});

/** A fake Google: one spreadsheet whose "Leads" tab can be read and written. */
function fakeGoogle({ grid, columnCount = 3, tokenError = null }) {
  const writes = [];
  const structure = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "oauth2.googleapis.com") {
      if (tokenError) return json(400, { error: tokenError, error_description: "Token has been expired or revoked." });
      return json(200, { access_token: "access-1", expires_in: 3599, scope: "https://www.googleapis.com/auth/drive.file" });
    }
    assert.equal(init.headers.authorization, "Bearer access-1");
    const path = decodeURIComponent(u.pathname);
    if (path.endsWith("values:batchUpdate")) { writes.push(...JSON.parse(init.body).data); return json(200, {}); }
    if (path.endsWith(":batchUpdate")) { structure.push(...JSON.parse(init.body).requests); return json(200, {}); }
    if (path.includes("/values/")) {
      const range = path.slice(path.indexOf("/values/") + 8);
      if (range === "'Leads'!1:1") return json(200, { range: "'Leads'!A1:Z1", values: [grid[0]] });
      if (range === "'Leads'!A1:A") return json(200, { range: "'Leads'!A1:A1000", values: grid.map((r) => [r[0] ?? ""]) });
      throw new Error("Unexpected range " + range);
    }
    return json(200, { properties: { title: "Leads file" }, sheets: [{ properties: { sheetId: 7, title: "Leads", index: 0, gridProperties: { rowCount: 1000, columnCount } } }] });
  };
  return { fetch, writes, structure };
}

/** A fake database answering the queries the sync loop makes. */
function fakePool({ tasks, connected = true }) {
  const updates = [];
  const job = {
    id: "job-1", user_id: "user-1", sheet_synced_at: null,
    sheet: { spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz", sheetId: 7, title: "Leads file", tab: "Leads", emailColumn: 0, headerRow: 0, width: 2 },
  };
  return {
    updates,
    async query(sql, args) {
      if (sql.includes("SELECT DISTINCT ON")) return { rows: [job] };
      if (sql.includes("clock_timestamp")) return { rows: [{ now: new Date("2026-09-29T09:00:00Z") }] };
      if (sql.startsWith("SELECT refresh_token FROM google_connection")) return { rows: connected ? [{ refresh_token: seal("1//refresh", SECRET) }] : [] };
      if (sql.includes("FROM task")) return { rows: tasks };
      updates.push({ sql, args });
      return { rows: [], rowCount: 1 };
    },
  };
}

const done = (id, email, row, reachable) => ({
  id: String(id), email, source_row: row, status: "done", reachable, result: {}, skip_reason: null, finished_at: new Date("2026-09-29T08:35:00Z"),
});

async function withGoogle(google, fn) {
  const saved = { fetch: global.fetch, env: { ...process.env } };
  global.fetch = google.fetch;
  Object.assign(process.env, { GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret", BETTER_AUTH_SECRET: SECRET });
  try {
    await fn();
  } finally {
    global.fetch = saved.fetch;
    process.env = saved.env;
  }
}

test("sync writes results beside the data, following moved rows", async () => {
  // Since import, a row was inserted above b@x.com and c@x.com was deleted.
  const grid = [["Email", "Name"], ["a@x.com", "Ann"], ["inserted@x.com", "New"], ["b@x.com", "Bo"]];
  const google = fakeGoogle({ grid });
  const pool = fakePool({ tasks: [done(1, "a@x.com", 1, "safe"), done(2, "b@x.com", 2, "invalid"), done(3, "c@x.com", 3, "safe")] });
  const logs = [];
  await withGoogle(google, async () => {
    const sync = createSheetSync({ pool, log: (...a) => logs.push(a.join(" ")), active: () => true, timeZone: "UTC" });
    await sync.syncAll();
  });

  // The grid is widened for three result columns after the two data columns, and statuses are coloured.
  assert.deepEqual(google.structure[0], { appendDimension: { sheetId: 7, dimension: "COLUMNS", length: 2 } });
  assert.equal(google.structure.filter((r) => r.addConditionalFormatRule).length, 3);
  assert.deepEqual(google.writes.map((w) => w.range), ["'Leads'!C1:E1", "'Leads'!C2:E2", "'Leads'!C4:E4"]);
  assert.deepEqual(google.writes[0].values, [RESULT_HEADERS]);
  assert.equal(google.writes[1].values[0][0], "Safe");
  assert.equal(google.writes[2].values[0][0], "Invalid");

  const final = pool.updates.find((u) => u.sql.includes("sheet_synced_at = $3"));
  assert.deepEqual(final.args[1], { resultColumn: 2, tab: "Leads", missing: 1, error: null, errorAt: null });
  assert.equal(final.args[2].toISOString(), "2026-09-29T09:00:00.000Z");
  assert.ok(pool.updates.some((u) => u.sql.includes("WHERE id = $1") && u.args[1]?.resultColumn === 2 && !u.sql.includes("sheet_synced_at")));
  assert.ok(logs.some((l) => l.includes("wrote 2 row(s), 1 not found")));
});

test("sync forgets a connection whose access was removed and tells the user", async () => {
  const google = fakeGoogle({ grid: [["Email"]], tokenError: "invalid_grant" });
  const pool = fakePool({ tasks: [done(1, "a@x.com", 1, "safe")] });
  await withGoogle(google, async () => {
    await createSheetSync({ pool, log() {}, active: () => true, timeZone: "UTC" }).syncAll();
  });
  assert.ok(pool.updates.some((u) => u.sql.startsWith("DELETE FROM google_connection")));
  const problem = pool.updates.find((u) => u.sql.includes("jsonb_build_object('error'"));
  assert.match(problem.args[1], /Google access was removed/);
  assert.equal(pool.updates.some((u) => u.sql.includes("sheet_synced_at = $3")), false);
  assert.equal(google.writes.length, 0);
});

test("sync is off without Google credentials", () => {
  const saved = { ...process.env };
  delete process.env.GOOGLE_CLIENT_ID;
  try {
    assert.equal(createSheetSync({ pool: {}, log() {}, active: () => true, timeZone: "UTC" }), null);
  } finally {
    process.env = saved;
  }
});
