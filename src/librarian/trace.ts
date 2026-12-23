import type { NodeOptions, Span } from "@sentry/node";
import type { ReviewResult } from "./reviewer.ts";
import type { VerdictValue } from "./verdict.ts";

// The librarian's night as one Sentry agent trace: what it did, how long it
// took and what it cost — never what it read. Three rules:
//
//   1. It can never change a run. During the night this module only notes plain
//      numbers in memory. Sentry is loaded, handed the notes and flushed in
//      finish(), after the report is printed, and gets FINISH_LIMIT_MS at most.
//   2. No text leaves. The spans are written by hand from numbers and fixed
//      words; none of Sentry's own integrations is installed (they would record
//      prompts, and each model call twice); and scrubSpan drops any attribute
//      or name that is not on the list below.
//   3. Only `librarian run` starts one (scripts/librarian.ts). Everything else
//      gets NO_TRACE.
//
// Names are Sentry's (@sentry/conventions, installed with @sentry/node):
// gen_ai.invoke_agent for the run, gen_ai.chat per model call,
// gen_ai.execute_tool per call our own code makes. What Sentry has no name for
// is under librarian.*.

export type ReviewKind = "record" | "report" | "tool";
export type ToolName = "read_queue" | "apply_decision" | "tell_search_engines";
export interface ToolOutcome { result: "ok" | "skipped" | "error"; httpStatus?: number | undefined }
export interface NightOutcome { passes: number; reviewed: number; spendRunUsd: number; stoppedBecause: string }

export interface ModelCallTrace { end(r: Pick<ReviewResult, "status" | "usage" | "costUsd">): void }
export interface ReviewTrace {
  modelCall(reviewerId: string): ModelCallTrace;
  end(decision: VerdictValue): void;
}
export interface NightTrace {
  review(kind: ReviewKind, planted: boolean): ReviewTrace;
  // `action` is one of our own moderation action names, never text.
  toolCall(name: ToolName, action?: string): { end(o: ToolOutcome): void };
  // Sends the trace. null: the run threw. Never rejects.
  finish(outcome: NightOutcome | null): Promise<void>;
}

const nothing = () => {};
export const NO_TRACE: NightTrace = {
  review: () => ({ modelCall: () => ({ end: nothing }), end: nothing }),
  toolCall: () => ({ end: nothing }),
  finish: async () => {},
};

// Runs one of the librarian's own calls as a traced tool call. The value or the
// error passes through untouched.
export async function tracedCall<T>(
  trace: NightTrace, name: ToolName, action: string | undefined, run: () => Promise<T>, outcome: (value: T) => ToolOutcome,
): Promise<T> {
  const call = trace.toolCall(name, action);
  let value: T;
  try {
    value = await run();
  } catch (err) {
    call.end({ result: "error" });
    throw err;
  }
  call.end(outcome(value));
  return value;
}

// ---- what may leave ---------------------------------------------------------

const ALLOWED_ATTRIBUTES = new Set([
  "gen_ai.operation.name", "gen_ai.agent.name", "gen_ai.provider.name", "gen_ai.request.model", "gen_ai.tool.name", "gen_ai.tool.type",
  "gen_ai.usage.input_tokens", "gen_ai.usage.cache_read.input_tokens", "gen_ai.usage.cache_creation.input_tokens",
  "gen_ai.usage.output_tokens", "gen_ai.usage.total_tokens", "gen_ai.cost.total_tokens",
  "http.response.status_code",
  "librarian.review.kind", "librarian.review.planted", "librarian.review.decision", "librarian.review.number",
  "librarian.result", "librarian.action", "librarian.cost_usd", "librarian.ledger_input_tokens",
  "librarian.passes", "librarian.reviewed", "librarian.stopped_because",
  // Added by the package itself: which SDK, which trace.
  "sentry.op", "sentry.origin", "sentry.environment", "sentry.release", "sentry.sample_rate", "sentry.trace_lifecycle",
  "sentry.segment.id", "sentry.segment.name", "sentry.segment.name.source", "sentry.sdk.name", "sentry.sdk.version",
  "sentry.sdk.integrations", "sentry.status.message",
]);
const ALLOWED_NAME = /^(invoke_agent librarian|review (record|report|tool)|chat [\w.-]{1,60}|execute_tool [a-z_]{1,40})$/;
const safeName = (name: unknown) => (typeof name === "string" && ALLOWED_NAME.test(name) ? name : "[withheld]");

type SpanJson = Parameters<NonNullable<NodeOptions["beforeSendSpan"]>>[0];

// The last gate before a span is sent. A Sentry upgrade, or an integration
// someone adds later, cannot put a new field on the wire without a line above.
export function scrubSpan(span: SpanJson): SpanJson {
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(span.attributes ?? {})) {
    if (ALLOWED_ATTRIBUTES.has(key)) attributes[key] = key === "sentry.segment.name" ? safeName(value) : value;
  }
  return { ...span, name: safeName(span.name), attributes: attributes as SpanJson["attributes"] };
}

export function sentryOptions(dsn: string): NodeOptions {
  return {
    dsn,
    // Its own environment, so the librarian is apart from the website's events.
    environment: "librarian",
    tracesSampleRate: 1,
    // Explicit, because each of these can also be set by a SENTRY_* variable,
    // and beforeSendSpan is skipped in the "static" lifecycle.
    traceLifecycle: "stream",
    debug: false,
    spotlight: false,
    beforeSendSpan: scrubSpan,
    beforeSend: () => null, // spans only: an error's message could quote a submission
    // Don't hook module loading: that is how AI libraries get traced by themselves.
    enableRuntimeChannelInjection: false,
    includeServerName: false,
    sendClientReports: false,
    dataCollection: {
      userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false,
      genAI: { inputs: false, outputs: false }, databaseQueryData: false, queues: false,
      stackFrameVariables: false, frameContextLines: 0,
    },
  };
}

// ---- the trace --------------------------------------------------------------

export type SentryLike = Pick<
  typeof import("@sentry/node"),
  "initWithoutDefaultIntegrations" | "startNewTrace" | "startInactiveSpan" | "close"
>;

const AGENT = "librarian";
const FLUSH_MS = 3500;
const FINISH_LIMIT_MS = 4000; // the promise is 5 seconds; this leaves room to exit

type Attributes = Record<string, string | number | boolean | undefined>;

// One noted step of the night. Parents always come before their children.
interface Note {
  name: string;
  op: string;
  parent: Note | null;
  attributes: Attributes;
  start: Date;
  end?: Date;
  failed: boolean;
}

export function nightTrace(loadSentry: () => Promise<SentryLike>, options: NodeOptions): NightTrace {
  const notes: Note[] = [];
  const begin = (parent: Note | null, name: string, op: string, attributes: Attributes): Note => {
    const note: Note = { name, op, parent, attributes, start: new Date(), failed: false };
    notes.push(note);
    return note;
  };
  const end = (note: Note, attributes: Attributes, failed = false) => {
    Object.assign(note.attributes, attributes);
    note.end = new Date();
    note.failed = failed;
  };

  const root = begin(null, `invoke_agent ${AGENT}`, "gen_ai.invoke_agent", {
    "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": AGENT,
  });

  async function send(): Promise<void> {
    const sentry = await loadSentry();
    sentry.initWithoutDefaultIntegrations(options);
    const spans = new Map<Note, Span>();
    sentry.startNewTrace(() => {
      for (const note of notes) {
        spans.set(note, sentry.startInactiveSpan({
          name: note.name, op: note.op, startTime: note.start, attributes: note.attributes,
          parentSpan: note.parent ? spans.get(note.parent)! : null,
        }));
      }
    });
    // Children before parents. A step the run never finished ends with the run.
    for (const note of notes.toReversed()) {
      const span = spans.get(note)!;
      if (note.failed || !note.end) span.setStatus({ code: 2, message: "internal_error" });
      span.end(note.end ?? root.end);
    }
    await sentry.close(FLUSH_MS);
  }

  let reviews = 0;
  return {
    review(kind, planted) {
      const review = begin(root, `review ${kind}`, "function", {
        "librarian.review.kind": kind, "librarian.review.planted": planted, "librarian.review.number": ++reviews,
      });
      return {
        modelCall(reviewerId) {
          const slash = reviewerId.indexOf("/"); // "provider/model"
          const model = reviewerId.slice(slash + 1);
          const call = begin(review, `chat ${model}`, "gen_ai.chat", {
            "gen_ai.operation.name": "chat", "gen_ai.agent.name": AGENT,
            "gen_ai.provider.name": reviewerId.slice(0, Math.max(slash, 0)), "gen_ai.request.model": model,
          });
          return {
            end: ({ status, usage: u, costUsd }) => {
              const cacheRead = u.cacheReadTokens ?? 0;
              const cacheWrite = u.cacheWriteTokens ?? 0;
              // Sentry's input count includes cached tokens. Anthropic reports
              // them apart from inputTokens; OpenAI reports them within it.
              const input = u.inputTokens + cacheRead + cacheWrite;
              end(call, {
                "gen_ai.usage.input_tokens": input,
                "gen_ai.usage.cache_read.input_tokens": cacheRead + (u.cachedWithinInputTokens ?? 0),
                "gen_ai.usage.cache_creation.input_tokens": cacheWrite,
                "gen_ai.usage.output_tokens": u.outputTokens,
                "gen_ai.usage.total_tokens": input + u.outputTokens,
                "gen_ai.cost.total_tokens": costUsd,
                // The spend ledger's own two figures, so the two can be compared.
                "librarian.cost_usd": costUsd,
                "librarian.ledger_input_tokens": u.inputTokens,
                "librarian.result": status,
              }, status === "error");
            },
          };
        },
        end: (decision) => end(review, { "librarian.review.decision": decision }),
      };
    },
    toolCall(name, action) {
      const call = begin(root, `execute_tool ${name}`, "gen_ai.execute_tool", {
        "gen_ai.operation.name": "execute_tool", "gen_ai.agent.name": AGENT,
        "gen_ai.tool.name": name, "gen_ai.tool.type": "function", "librarian.action": action,
      });
      return {
        end: ({ result, httpStatus }) =>
          end(call, { "librarian.result": result, "http.response.status_code": httpStatus }, result === "error"),
      };
    },
    async finish(outcome) {
      end(root, outcome ? {
        "librarian.passes": outcome.passes, "librarian.reviewed": outcome.reviewed,
        "librarian.cost_usd": outcome.spendRunUsd, "librarian.stopped_because": outcome.stoppedBecause,
      } : {}, !outcome);
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, FINISH_LIMIT_MS); });
      // The night is over; a fault inside one of Sentry's own timers or sockets
      // must not decide its exit code.
      process.on("uncaughtException", nothing);
      try {
        await Promise.race([send(), limit]);
      } catch {
        // Best-effort: no trace tonight.
      } finally {
        clearTimeout(timer);
        process.off("uncaughtException", nothing);
      }
    },
  };
}

// The trace for a real run. No Sentry address, or LIBRARIAN_TRACE=0: nothing is
// noted and Sentry is never loaded.
export function startNightTrace(env: NodeJS.ProcessEnv): NightTrace {
  if (!env.SENTRY_DSN || env.LIBRARIAN_TRACE === "0") return NO_TRACE;
  return nightTrace(() => import("@sentry/node"), sentryOptions(env.SENTRY_DSN));
}
