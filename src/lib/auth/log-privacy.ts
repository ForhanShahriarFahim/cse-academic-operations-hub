/**
 * BUG-LOG-PRIVACY D-3: Better Auth writes its own log lines, some with request values, such as a
 * refused address with its query string. The lines stay, without email addresses, the query part of
 * web addresses, or the content of attached data. Database errors are already clean (src/db/error-privacy.ts).
 */
import { holdsNoValues, stackLocations } from "@/db/error-privacy";

const EMAIL = /[^\s@"'<>()[\]/?#=&:;,]+(?:@|%40)[^\s@"'<>()[\]/?#=&;,]+/gi;
/** "Invalid callbackURL: <what the request sent>", and the same for the other addresses it checks. */
const REFUSED_ADDRESS = /^(Invalid \w+: )([\s\S]+)$/;
const WORD = /^\w{1,40}$/;
/** The error codes of the OAuth standard, which a provider sends back as text. */
const OAUTH_CODES = new Set(["access_denied", "invalid_request", "invalid_client", "invalid_grant", "invalid_scope", "unauthorized_client", "unsupported_grant_type", "unsupported_response_type", "server_error", "temporarily_unavailable"]);

const withoutEmails = (text: string) => text.replace(EMAIL, "[email hidden]");

/** Site and path only. A request can send anything here, also text that is not an address. */
function refusedAddress(value: string): string {
  const end = value.search(/[?#]/);
  const kept = end < 0 ? value : value.slice(0, end);
  const site = /^(?:https?:\/\/(?:[^\s/@]*@)?([^\s/@]+))?(\/[^\s]*)?$/i.exec(kept);
  if (!site || (!site[1] && !site[2])) return "[hidden]";
  const scheme = site[1] ? `${kept.slice(0, kept.indexOf(":")).toLowerCase()}://` : "";
  return `${scheme}${site[1] ?? ""}${(site[2] ?? "").slice(0, 200)}${end < 0 ? "" : `${value[end]}[hidden]`}`;
}

export function privateSafeText(message: string): string {
  const refused = REFUSED_ADDRESS.exec(message);
  if (refused) return withoutEmails(refused[1] + refusedAddress(refused[2]));
  return withoutEmails(message.replace(/([^\s?#])([?#])[^\s"'`)]+/g, "$1$2[hidden]"));
}

/** What a log line may say about something attached to it; a clean database error is kept whole. */
function attached(value: unknown): string | Error {
  if (holdsNoValues(value)) return value;
  if (value instanceof Error) {
    const { name, code, status, cause } = value as Error & { code?: unknown; status?: unknown };
    const codes = [code, status].filter((item) => typeof item === "number" || (typeof item === "string" && WORD.test(item)));
    const head = `${WORD.test(name) ? name : "Error"}${codes.length ? ` ${codes.join(" ")}` : ""} [message hidden]`;
    const inner = cause instanceof Error && !holdsNoValues(cause) ? [`caused by ${attached(cause)}`] : [];
    return [head, ...stackLocations(value), ...inner].join("\n");
  }
  if (typeof value === "string") return OAUTH_CODES.has(value) ? value : "[text hidden]";
  if (value && typeof value === "object") return `[hidden: ${Object.keys(value).filter((key) => WORD.test(key)).slice(0, 10).join(", ") || "data"}]`;
  return typeof value === "function" || typeof value === "symbol" ? "[hidden]" : String(value);
}

/** Better Auth's `logger.log`. Its default level still applies, so only warnings and errors arrive. */
export function writeAuthLog(level: "debug" | "info" | "warn" | "error", message: unknown, ...args: unknown[]): void {
  const parts = [typeof message === "string" ? privateSafeText(message) : attached(message), ...args.map(attached)];
  const line = [`${new Date().toISOString()} ${level.toUpperCase()} [Better Auth]:`, ...parts.filter((part) => typeof part === "string" && part)].join(" ");
  // A constant format, so that text from a request is never read as one.
  const write = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  write("%s", line, ...parts.filter((part) => typeof part !== "string"));
}
