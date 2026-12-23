/** Whether a PostgreSQL address demands a server whose certificate is checked. Shared by deploy:check and db:move. */
export function tlsProblem(address: string): string | null {
  const { searchParams } = new URL(address);
  // The driver checks the server's certificate for verify-full, and today treats require and verify-ca the same way,
  // but says that will change. Only verify-full is safe to rely on.
  if (searchParams.get("sslmode") !== "verify-full") return "does not require a verified TLS connection. Add sslmode=verify-full.";
  if (searchParams.get("uselibpqcompat")) return "sets uselibpqcompat, which can weaken the TLS check. Remove it.";
  return null;
}
