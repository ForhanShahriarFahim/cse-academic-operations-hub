import type { Metadata } from "next";
import { PrivacyView } from "@/components/public-info-pages";
import { buildPublicPageMetadata } from "@/lib/site-metadata";

export const dynamic = "force-dynamic";
export const metadata: Metadata = buildPublicPageMetadata({
  title: "Privacy",
  description: "Privacy policy for the Pundra Academic Operations Portal: what information is kept, Google sign-in, security, and contact details.",
  path: "/privacy",
});

export default async function PrivacyPage() {
  return <PrivacyView />;
}
