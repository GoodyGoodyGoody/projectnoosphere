// Loaded with --import before scripts/librarian.ts in the trace tests. Nothing
// the script does with fetch() may reach the real world: the models, IndexNow
// and this machine's own bots dashboard (port 3011) are all answered here.
import { registerHooks } from "node:module";
import { modelFetch } from "./librarian-trace-stand-ins.ts";

const realFetch = globalThis.fetch;
const api = process.env.NOOSPHERE_API_BASE!;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url.startsWith(`${api}/`)) return realFetch(input, init);
  const model = modelFetch(url, init);
  if (model) return model;
  if (url === "http://127.0.0.1:3011/api/usage") return Response.json({});
  if (url === "https://zz.test/key.txt") return new Response("ZZINDEXKEY");
  if (url === "https://api.indexnow.org/indexnow") return new Response("", { status: 202 });
  throw new Error(`the trace test has no stand-in for ${url}`);
};

// A broken Sentry package, in the ways a package can be broken.
const boom = `() => { throw new Error("Sentry is broken"); }`;
const span = `{ setStatus() {}, end() {} }`;
const BROKEN: Record<string, string> = {
  "throws at once": `export const initWithoutDefaultIntegrations = ${boom}, startNewTrace = ${boom}, startInactiveSpan = ${boom}, close = ${boom};`,
  "throws when closing": `export const initWithoutDefaultIntegrations = () => {}, startNewTrace = (f) => f(), startInactiveSpan = () => (${span}), close = ${boom};`,
  "throws from a timer, then hangs": `export const initWithoutDefaultIntegrations = () => { setTimeout(${boom}, 1); Promise.reject(new Error("Sentry is broken")); },
    startNewTrace = (f) => f(), startInactiveSpan = () => (${span}), close = () => new Promise(() => {});`,
  "will not load": `throw new Error("Sentry is broken");`,
  // Importing it at all is the failure: proves an untraced command never does.
  "must not be loaded": `process.stdout.write("SENTRY WAS LOADED"); export const initWithoutDefaultIntegrations = () => {};`,
};
const broken = process.env.TRACE_TEST_SENTRY;
if (broken) {
  const source = BROKEN[broken];
  if (!source) throw new Error(`unknown TRACE_TEST_SENTRY: ${broken}`);
  registerHooks({
    resolve: (specifier, context, next) => (specifier === "@sentry/node"
      ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
      : next(specifier, context)),
  });
}
