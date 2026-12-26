import type { Metadata } from "next";
import { TermsView } from "@/components/public-info-pages";
import { buildPublicPageMetadata } from "@/lib/site-metadata";

export const dynamic = "force-dynamic";
export const metadata: Metadata = buildPublicPageMetadata({
  title: "Terms of use",
  description: "Terms of use for reading the published routine and using staff accounts in the Pundra Academic Operations Portal.",
  path: "/terms-of-use",
});

export default async function TermsOfUsePage() {
  return <TermsView />;
}
