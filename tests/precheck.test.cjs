/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { require: requireTs } = require("tsx/cjs/api");
const { root } = require("./dispatcher-support.cjs");

const { precheck, suspectedTypoDomains } = requireTs("../src/lib/precheck.ts", __filename);

/** Loads mail-domain.ts with `mx` standing in for DNS: a list of MX hosts, or an error code. */
function mailDomain(mx) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, "src/lib/mail-domain.ts"), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, Date, setTimeout, Object, Promise,
    require(name) {
      if (name === "server-only") return {};
      if (name === "node:dns") return { promises: { resolveMx: async domain => {
        const answer = mx[domain];
        if (typeof answer === "string") throw Object.assign(new Error(answer), { code: answer });
        return (answer ?? []).map(exchange => ({ exchange, priority: 10 }));
      } } };
      throw new Error("Unexpected import: " + name);
    },
  });
  return exports;
}

test("a domain one letter from a popular provider is only a suspected typo", () => {
  // Without a mail lookup (the upload preview before the server answers).
  for (const domain of ["aon.com", "msc.com", "yahoo.co.id", "gmial.com"]) {
    assert.equal(precheck(`jane@${domain}`)?.kind, "typo", domain);
  }
  assert.deepEqual([...suspectedTypoDomains(["a@aon.com", "b@gmial.com", "c@example.org", "bad"])], ["aon.com", "gmial.com"]);
});

test("a suspected typo is skipped only when its domain can't receive email", () => {
  const noMail = domain => domain === "gmial.com";
  // Real companies and regional providers are checked normally.
  assert.equal(precheck("jane@aon.com", noMail), null);
  assert.equal(precheck("jane@yahoo.co.id", noMail), null);
  const typo = precheck("Jane@gmial.com", noMail);
  assert.equal(typo.kind, "typo");
  assert.equal(typo.fix, "Jane@gmail.com");
  // Other prechecks still apply to a domain that isn't a typo.
  assert.equal(precheck("info@aon.com", noMail)?.kind, "role");
});

test("domains without mail: no MX, null MX, localhost, no such domain or broken DNS", async () => {
  const { domainsWithoutMail } = mailDomain({
    "aon.com": ["aon-com.mail.protection.outlook.com"],
    "gmail.co": [""], // null MX, as Node reports it
    "aol.co": ["."],
    "yandex.co": ["localhost"],
    "gmial.com": "ENODATA",
    "protonmail.co": "ENOTFOUND",
    "icloud.co": "ESERVFAIL",
    // Our resolver failing must not skip anyone.
    "slow.example": "ETIMEOUT",
    "refused.example": "ECONNREFUSED",
  });
  const none = await domainsWithoutMail(["AON.com", "gmail.co", "aol.co", "yandex.co", "gmial.com",
    "protonmail.co", "icloud.co", "slow.example", "refused.example"]);
  assert.deepEqual([...none].sort(), ["aol.co", "gmail.co", "gmial.com", "icloud.co", "protonmail.co", "yandex.co"]);
});
