"use client";

import { useEffect, useState } from "react";

const stamp = () => new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
}).format(new Date());

/** The moment the sheet is printed (Asia/Dhaka), refreshed just before printing. Falls back to the server's generation time. */
export function PrintedAt({ generated }: { generated: string }) {
  const [printed, setPrinted] = useState<string | null>(null);
  useEffect(() => {
    const update = () => setPrinted(stamp());
    window.addEventListener("beforeprint", update);
    return () => window.removeEventListener("beforeprint", update);
  }, []);
  return <>{printed ? `Printed ${printed}` : `Generated ${generated}`} (Asia/Dhaka)</>;
}
