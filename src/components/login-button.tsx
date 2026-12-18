"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";

export function SignOutButton({ variant = "sidebar" }: { variant?: "sidebar" | "primary" }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const className = variant === "primary"
    ? "inline-flex min-h-[42px] items-center justify-center rounded-md bg-[var(--color-pine)] px-4 py-2 text-[14px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
    : "mt-2 rounded-md border border-white/25 px-2.5 py-1 text-[12.5px] text-[#e9ece8] hover:bg-white/10 disabled:opacity-60";
  return <button type="button" disabled={busy} onClick={async () => {
    setBusy(true);
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }} className={className}>
    {busy ? "Signing out…" : "Sign out"}
  </button>;
}
