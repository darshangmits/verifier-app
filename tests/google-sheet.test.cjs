/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { require: requireTs } = require("tsx/cjs/api");
const { sheetCsvUrl, isSheetDownloadHost, sheetNameFromDisposition } = requireTs("../src/lib/google-sheet.ts", __filename);

const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc";

test("editor link becomes a CSV export of the linked tab", () => {
  assert.equal(
    sheetCsvUrl(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=123456`),
    `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=123456`,
  );
  assert.equal(
    sheetCsvUrl(`  https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing  `),
    `https://docs.google.com/spreadsheets/d/${id}/export?format=csv`,
  );
  assert.equal(
    sheetCsvUrl(`https://docs.google.com/spreadsheets/u/0/d/${id}/edit`),
    null,
  );
  assert.equal(
    sheetCsvUrl(`https://docs.google.com/spreadsheets/d/${id}/edit?gid=42#gid=42`),
    `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=42`,
  );
});

test("published link becomes the published CSV", () => {
  assert.equal(
    sheetCsvUrl("https://docs.google.com/spreadsheets/d/e/2PACX-1vR_abc-123/pubhtml?gid=7"),
    "https://docs.google.com/spreadsheets/d/e/2PACX-1vR_abc-123/pub?output=csv&gid=7",
  );
});

test("non-sheet links are rejected", () => {
  for (const link of [
    "",
    "not a url",
    `http://docs.google.com/spreadsheets/d/${id}/edit`,
    `https://docs.google.com.evil.io/spreadsheets/d/${id}/edit`,
    `https://docs.google.com/document/d/${id}/edit`,
    "https://docs.google.com/spreadsheets/d/short/edit",
    "http://169.254.169.254/latest/meta-data",
  ]) {
    assert.equal(sheetCsvUrl(link), null, link);
  }
});

test("redirects are only followed to Google download hosts", () => {
  assert.equal(isSheetDownloadHost("docs.google.com"), true);
  assert.equal(isSheetDownloadHost("doc-0s-4k-sheets.googleusercontent.com"), true);
  assert.equal(isSheetDownloadHost("accounts.google.com"), false);
  assert.equal(isSheetDownloadHost("googleusercontent.com.evil.io"), false);
});

test("sheet name comes from the download's file name", () => {
  assert.equal(sheetNameFromDisposition(`attachment; filename="Leads - Sheet1.csv"; filename*=UTF-8''Leads%20%E2%80%93%20Sheet1.csv`), "Leads – Sheet1");
  assert.equal(sheetNameFromDisposition(`attachment; filename="Leads.csv"`), "Leads");
  assert.equal(sheetNameFromDisposition(null), null);
  // A tab named like its spreadsheet isn't repeated.
  assert.equal(sheetNameFromDisposition(`attachment; filename="leads_2023 - leads_2023.csv"`), "leads_2023");
});
