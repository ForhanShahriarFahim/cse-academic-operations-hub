/**
 * DEP-01A D-8: `npm run deploy:check` reads the production settings and names what is missing or
 * unsafe. It opens no database and no network connection, and prints setting names, never values.
 */
import { DatabaseConfigurationError, loadDatabaseEnvironment } from "../src/db/environment";
import { databaseTarget } from "../src/db/target";

type Settings = Record<string, string | undefined>;
export interface DeployFinding { setting: string; ok: boolean; message: string }

const PLACEHOLDER = /replace-with|USER:PASSWORD@HOST|example\.(?:com|edu|org|test)|YOUR_/i;
const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$|\.(?:localhost|local|test|invalid)$/i;
/** Next.js 16 needs this version or newer. */
const NODE_MINIMUM = [20, 9] as const;

function checkDatabase(env: Settings): string | null {
  const value = env.DATABASE_URL;
  if (!value) return "is not set. A deployed portal needs hosted PostgreSQL; the local database cannot be used.";
  if (PLACEHOLDER.test(value)) return "still holds the example text.";
  try {
    const target = databaseTarget({ ...env, NODE_ENV: "production" } as NodeJS.ProcessEnv);
    if (target.mode === "postgresql" && target.local) return "points at this computer, which a deployed portal cannot reach.";
  } catch (error) {
    return error instanceof DatabaseConfigurationError ? `is not usable: ${error.message.replace(/^DATABASE_URL /, "it ")}` : "is not usable.";
  }
  const { searchParams, password } = new URL(value);
  if (!password && !searchParams.get("password")) return "has no password.";
  // The driver checks the server's certificate for verify-full, and today treats require and verify-ca the same way,
  // but says that will change. Only verify-full is safe to rely on.
  if (searchParams.get("sslmode") !== "verify-full") return "does not require a verified TLS connection. Add sslmode=verify-full.";
  if (searchParams.get("uselibpqcompat")) return "sets uselibpqcompat, which can weaken the TLS check. Remove it.";
  return null;
}

function checkOrigin(env: Settings): string | null {
  const value = env.BETTER_AUTH_URL?.trim();
  if (!value) return "is not set. It must be the final HTTPS address of the portal.";
  let url: URL;
  try { url = new URL(value); } catch { return "is not a valid address."; }
  if (url.protocol !== "https:") return "must start with https://.";
  if (LOCAL_HOST.test(url.hostname)) return "points at a local address, not the final one.";
  if (PLACEHOLDER.test(value)) return "still holds an example address.";
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return "must be only the address, with no path or anything after it.";
  return null;
}

function checkSecret(env: Settings): string | null {
  const value = env.BETTER_AUTH_SECRET;
  if (!value) return "is not set. Sign-in stays closed without it.";
  if (PLACEHOLDER.test(value)) return "still holds the example text.";
  if (value.length < 32) return "is shorter than 32 characters.";
  if (new Set(value).size < 10) return "is too repetitive. Generate a random one.";
  return null;
}

function checkGoogle(env: Settings): string | null {
  const names = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;
  const missing = names.filter((name) => !env[name]);
  if (missing.length === 1) return `${missing[0]} is missing. Set both, or neither to use password sign-in only.`;
  const placeholder = names.find((name) => PLACEHOLDER.test(env[name] ?? ""));
  return placeholder ? `${placeholder} still holds the example text.` : null;
}

function checkNode(version: string): string | null {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return major > NODE_MINIMUM[0] || (major === NODE_MINIMUM[0] && minor >= NODE_MINIMUM[1])
    ? null : `is older than ${NODE_MINIMUM.join(".")}, the oldest version Next.js supports.`;
}

export function inspectDeployment(env: Settings, nodeVersion = process.version): DeployFinding[] {
  const google = env.GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_SECRET;
  const results: [string, string | null, string][] = [
    ["DATABASE_URL", checkDatabase(env), "hosted PostgreSQL over verified TLS"],
    ["BETTER_AUTH_URL", checkOrigin(env), "an HTTPS address"],
    ["BETTER_AUTH_SECRET", checkSecret(env), "long enough"],
    ["Google sign-in", checkGoogle(env), google ? "both settings present" : "not set; password sign-in only"],
    ["Node.js", checkNode(nodeVersion), "supported version on this computer; use the same one on the host"],
  ];
  return results.map(([setting, problem, fine]) => ({ setting, ok: !problem, message: problem ?? fine }));
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/deploy-check.ts")) {
  try {
    loadDatabaseEnvironment("production");
    const findings = inspectDeployment(process.env);
    console.log("Deployment settings (production files and process values; no database opened, no values shown)");
    for (const { setting, ok, message } of findings) console.log(`  ${ok ? "ok     " : "PROBLEM"}  ${setting}: ${message}`);
    const problems = findings.filter((finding) => !finding.ok).length;
    console.log(problems
      ? `${problems} problem(s). Fix them before deploying (docs/operations/DEPLOYMENT.md).`
      : "The settings look complete. This does not test the database, Google or the host.");
    process.exitCode = problems ? 1 : 0;
  } catch (error) {
    console.error(error instanceof DatabaseConfigurationError ? error.message : "The deployment settings could not be read.");
    process.exitCode = 1;
  }
}
