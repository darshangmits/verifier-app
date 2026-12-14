/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { require: requireTs } = require("tsx/cjs/api");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "dispatcher/index.ts"), "utf8");
const startup = source.lastIndexOf("\nmain().catch(");
if (startup < 0) throw new Error("Dispatcher startup not found");
const code = ts.transpileModule(source.slice(0, startup) + [
  "\nglobalThis.probe = { claim, verify, saveResult, failOrRetry, putBack, requeueOrphans,",
  "finishReadyJobs, acquireSingleInstanceLock, checkEngineHealth, tick, pump,",
  "getEngine: () => engine, inFlight, restingPatterns, lookupMailHost, isResting, readSelfCheck,",
  "getSelfCheck: () => selfCheck, sendFinishedEmails, sendWebhooks,",
  "pausedUntil: () => pausedUntil, mailBlocked: () => mailBlocked };",
].join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

// `mx` maps a domain to its MX host names; other domains have none.
// `webhook` answers each webhook call: (url, secret, event, payload) => result.
function dispatcher({ pool, query, fetch, timezone = "UTC", env = {}, mx = {}, webhook } = {}) {
  const calls = [], signals = {}, exits = [], timers = [], clients = new Set(), mails = [], webhooks = [];
  let now = Date.now();
  const pending = new Set();
  const track = work => {
    pending.add(work);
    work.then(() => pending.delete(work), () => pending.delete(work));
    return work;
  };
  const invoke = (sql, args) => {
    calls.push({ sql, args });
    const work = Promise.resolve().then(() => query
      ? query(sql, args)
      : pool ? pool.query(sql, args) : { rows: [], rowCount: 1 });
    return track(work);
  };
  class TestPool {
    query(sql, args) { return invoke(sql, args); }
    async connect() {
      if (!pool) return { query: invoke, on() {}, release() {} };
      const client = await track(pool.connect());
      clients.add(client);
      return {
        query: (sql, args) => track(client.query(sql, args)),
        on: (...args) => client.on(...args),
        release() { clients.delete(client); client.release(); },
      };
    }
  }
  const context = vm.createContext({
    exports: {},
    require(name) {
      if (name === "pg") return { Pool: TestPool };
      if (name === "./sheets") return { startSheetSync() {} };
      if (name === "../src/lib/mail") return { async sendActionEmail(mail) { mails.push(mail); } };
      if (name === "../src/lib/secret-box") return requireTs("../src/lib/secret-box.ts", __filename);
      if (name === "../src/lib/webhook-send") return { async sendWebhook(url, secret, event, payload) {
        webhooks.push({ url, secret, event, payload });
        return webhook ? webhook(url, secret, event, payload) : { ok: true, status: 200, error: null };
      } };
      if (name === "dotenv") return { config() {} };
      if (name === "node:http") return { createServer() { throw new Error("Unexpected listener"); } };
      if (name === "node:dns") return { promises: {
        resolveMx: async domain => (mx[domain] ?? []).map(exchange => ({ exchange, priority: 10 })),
      } };
      throw new Error("Unexpected import: " + name);
    },
    process: {
      env: { DATABASE_URL: "mock", DISPATCHER_TOKEN: "test", APP_TIMEZONE: timezone, ...env },
      on(sig, fn) { signals[sig] = fn; },
      exit(code) { exits.push(code); },
    },
    console: { log() {}, error() {} },
    Date: class extends Date {
      constructor(value) { super(value === undefined ? now : value); }
      static now() { return now; }
    },
    fetch: fetch || (async () => { throw new Error("Engine unreachable"); }),
    AbortSignal: { timeout() {} },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    setInterval(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout(id) { if (timers[id - 1]) timers[id - 1].cleared = true; },
    clearInterval(id) { if (timers[id - 1]) timers[id - 1].cleared = true; },
  });
  vm.runInContext(code, context, { filename: "dispatcher/index.ts" });
  return {
    api: context.probe, calls, signals, exits, timers, mails, webhooks,
    advance(ms) { now += ms; },
    async flush() {
      await new Promise(setImmediate);
      while (pending.size) await Promise.allSettled([...pending]);
    },
    async close() {
      await this.flush();
      for (const client of clients) client.release(true);
      clients.clear();
    },
  };
}

function response(status, body) {
  return { status, ok: status >= 200 && status < 300,
    text: async () => typeof body === "string" ? body : JSON.stringify(body),
    json: async () => typeof body === "string" ? JSON.parse(body) : body };
}

async function dispatcherStatus(value, updatedAt = new Date()) {
  const jobs = fs.readFileSync(path.join(root, "src/lib/jobs.ts"), "utf8");
  const js = ts.transpileModule(jobs, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(js, {
    exports, process: { env: {} },
    require(name) {
      if (name === "@/db") return { db: { select: () => ({
        from: () => ({ where: async () => [{ value, updatedAt }] }),
      }) } };
      if (name === "drizzle-orm") return { eq() {} };
      if (name === "@/db/app-schema") return { setting: { key: "dispatcher" } };
      return {};
    },
  });
  return exports.getDispatcherStatus();
}

module.exports = { dispatcher, response, dispatcherStatus, root };
