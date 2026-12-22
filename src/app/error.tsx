"use client";

import Link from "next/link";
import { useEffect } from "react";

/** DEP-01A D-7: unexpected failure on a public or sign-in page. Portal pages keep their own page inside the shell. */
export default function PageError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main id="main" className="grid min-h-screen place-items-center px-4 py-8">
      <title>Page not available — Pundra Academic Operations Portal</title>
      <div role="alert" className="max-w-md rounded-lg border border-[var(--color-line)] bg-sheet p-6">
        <p className="text-[12.5px] text-muted">Pundra Academic Operations</p>
        <h1 className="font-display mt-1 text-[24px] font-semibold leading-snug">This page could not be loaded</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
          The portal may be busy or under maintenance. Try again in a few minutes. If it keeps happening, tell the department office
          {error.digest ? <> and quote reference <span className="font-mono">{error.digest}</span></> : null}.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => retry()} className="min-h-11 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white">Try again</button>
          <Link href="/public/routine" className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-sheet px-4 text-[13.5px] font-medium">Public routine</Link>
        </div>
      </div>
    </main>
  );
}
