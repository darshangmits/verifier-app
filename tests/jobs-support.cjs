/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { require: requireTs } = require("tsx/cjs/api");
const { drizzle } = require("drizzle-orm/node-postgres");
const { root } = require("./dispatcher-support.cjs");
const appSchema = requireTs("../src/db/app-schema.ts", __filename);
const authSchema = requireTs("../src/db/auth-schema.ts", __filename);
function serverModule(pool, file, env = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, Date, Set, AbortSignal,
    process: { env: { DISPATCHER_WAKE_URL: "http://test.invalid", ...env } },
    fetch: async () => ({}), // No real dispatcher wake requests in tests.
    require(name) {
      if (name === "server-only") return {};
      if (name === "@/db") return { db: drizzle(pool, { schema: { ...appSchema, ...authSchema } }) };
      if (name === "@/db/app-schema") return appSchema;
      if (name === "@/db/auth-schema") return authSchema;
      if (name === "@/lib/precheck") return requireTs("../src/lib/precheck.ts", __filename);
      // No DNS in tests: every suspected typo domain counts as unable to receive email.
      if (name === "@/lib/mail-domain") return { domainsWithoutMail: async domains => new Set(domains) };
      if (name === "@/lib/results") return requireTs("../src/lib/results.ts", __filename);
      if (name === "@/lib/roles") return requireTs("../src/lib/roles.ts", __filename);
      if (name === "@/lib/admin-store") return serverModule(pool, "src/lib/admin-store.ts", env);
      if (name === "drizzle-orm") return require("drizzle-orm");
      throw new Error("Unexpected import: " + name);
    },
  }, { filename: file });
  return exports;
}
const jobs = (pool, env) => serverModule(pool, "src/lib/jobs.ts", env);
const accounts = pool => serverModule(pool, "src/lib/admin-store.ts");
const stats = pool => serverModule(pool, "src/lib/stats.ts");
const feedback = pool => serverModule(pool, "src/lib/feedback.ts");
module.exports = { jobs, accounts, stats, feedback };
