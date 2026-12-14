/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { require: requireTs } = require("tsx/cjs/api");
const { reasonFor, summarize } = requireTs("../src/lib/results.ts", __filename);

const address = "target@example.com";
const accepted = { smtp: { is_deliverable: true, is_catch_all: false } };
const probe = (attempt, stage, code, ...messages) => ({ attempt, stage, response: { code, messages } });

test("successful SMTP check shows its reply without guaranteeing delivery", () => {
  const row = summarize(address, "safe", {
    ...accepted,
    debug: { smtp: { probes: [probe(1, "catch_all", "550", "5.1.1 User unknown"), probe(1, "recipient", "250", "2.1.5 OK")] } },
  });
  assert.equal(row.reason, "SMTP check passed; delivery is not guaranteed.");
  assert.equal(row.serverReply, "250 2.1.5 OK");
  assert.equal(row.deliverable, true);
});

test("failed catch-all attempt shows uncertainty and the latest reply", () => {
  const row = summarize(address, "unknown", {
    smtp: { error: { message: "transient: Try later" } },
    debug: { smtp: { probes: [
      probe(1, "catch_all", "550", "5.1.1 User unknown"),
      probe(1, "recipient", "451", "4.7.1 Try later"),
      probe(2, "catch_all", "451", "4.7.1 Try again later"),
    ] } },
  });
  assert.match(row.reason, /catch-all check was inconclusive/);
  assert.equal(row.serverReply, "451 4.7.1 Try again later");
  assert.equal(row.catchAll, null);
  assert.equal(row.deliverable, null);
});

test("skipped catch-all and unprobed catch-all recipients do not display false certainty", () => {
  const skipped = summarize(address, "safe", { ...accepted, debug: { smtp: { catch_all_skipped: true } } });
  assert.equal(skipped.catchAll, null);
  assert.equal(skipped.deliverable, true);
  const catchAll = summarize(address, "risky", { smtp: { is_deliverable: true, is_catch_all: true } });
  assert.equal(catchAll.catchAll, true);
  assert.equal(catchAll.deliverable, null);
});

test("transport failures retain their diagnostic when no server replied", () => {
  const row = summarize(address, "unknown", {
    smtp: { error: { message: "Timeout" } },
    debug: { smtp: { probes: [{ attempt: 1, stage: "recipient", error: "Timeout error: 45s" }] } },
  });
  assert.equal(row.serverReply, "Timeout error: 45s");
});

test("old results and non-SMTP methods remain readable", () => {
  assert.equal(summarize(address, "safe", accepted).serverReply, null);
  assert.equal(summarize(address, "safe", accepted).catchAll, false);
  assert.equal(summarize(address, "unknown", { smtp: { error: { message: "legacy error" } } }).serverReply, "legacy error");
  for (const type of ["Api", "Headless"]) {
    assert.equal(summarize(address, "safe", { ...accepted, debug: { smtp: { verif_method: { type } } } }).reason,
      "Verification checks passed; delivery is not guaranteed.");
  }
});

test("unreachable and silent mail servers say so, and suggest retrying later", () => {
  const noConnection = summarize(address, "unknown", {
    smtp: { error: { type: "IOError", message: "TCP connect timed out" } },
    debug: { smtp: { probes: [{ attempt: 1, stage: "catch_all", error: "I/O error: TCP connect timed out" }] } },
  });
  assert.equal(noConnection.reason, "Could not connect to the mail server. Try again later.");
  const noAnswer = summarize(address, "unknown", {
    smtp: { error: { type: "Timeout", message: { secs: 45, nanos: 0 } } },
    debug: { smtp: { probes: [{ attempt: 1, stage: "catch_all", error: "Timeout error: 45s" }] } },
  });
  assert.equal(noAnswer.reason, "The mail server did not answer in time. Try again later.");
  assert.equal(noAnswer.serverReply, "Timeout error: 45s");
});

test("a refused sender address is explained, even on the catch-all probe", () => {
  const row = summarize(address, "unknown", {
    smtp: {
      error: { type: "AsyncSmtpError", message: "permanent: 5.1.0 <check@example.org>: Sender address rejected: User unknown" },
      description: "SenderRejected",
    },
    debug: { smtp: { probes: [probe(1, "catch_all", "550", "5.1.0 <check@example.org>: Sender address rejected: User unknown")] } },
  });
  assert.equal(row.reason, "The mail server refused the checker's sender address, so it didn't say whether this mailbox exists.");
});

test("a null MX domain can't receive email", () => {
  const row = summarize(address, "invalid", { mx: { accepts_mail: false, records: [] } });
  assert.equal(row.reason, "The domain has no mail server, so it cannot receive email.");
});

test("a catch-all answer from the engine's cache says so", () => {
  const raw = { is_reachable: "risky", smtp: { is_catch_all: true, is_deliverable: true }, debug: { smtp: { catch_all_cached: true } } };
  assert.match(reasonFor("risky", raw), /found in the last day/);
  assert.doesNotMatch(reasonFor("risky", { ...raw, debug: { smtp: {} } }), /last day/);
});

test("each result gets one clear next step", () => {
  const { nextStep } = requireTs("../src/lib/results.ts", __filename);
  assert.equal(nextStep("safe", accepted, null), "Send");
  assert.equal(nextStep("invalid", { smtp: { is_deliverable: false } }, null), "Remove");
  assert.equal(nextStep("invalid", {}, "someone@gmail.com"), "Fix typo");
  assert.equal(nextStep("risky", { smtp: { is_deliverable: true, is_catch_all: true } }, null), "Send with care");
  assert.equal(nextStep("risky", { misc: { is_disposable: true } }, null), "Remove");
  assert.equal(nextStep("risky", { smtp: { is_disabled: true } }, null), "Remove");
  assert.equal(nextStep("risky", { smtp: { has_full_inbox: true } }, null), "Re-check later");
  assert.equal(nextStep("unknown", {}, null), "Re-check later");
  assert.equal(nextStep("failed", null, null), "Re-check later");
  assert.equal(nextStep("skipped", { skipped: { kind: "role" } }, null), "Send with care");
  assert.equal(nextStep("skipped", { skipped: { kind: "typo", fix: "a@gmail.com" } }, "a@gmail.com"), "Fix typo");
  assert.equal(nextStep("skipped", { skipped: { kind: "disposable" } }, null), "Remove");
  for (const s of ["queued", "running", "duplicate", "cancelled"]) assert.equal(nextStep(s, null, null), null);
  assert.equal(summarize(address, "safe", accepted).next, "Send");
});
