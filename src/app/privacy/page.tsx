import type { Metadata } from "next";
import { PrivacyView } from "@/components/public-info-pages";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Privacy",
  description: "Privacy policy for the CSE Academic Operations Portal: what information is kept, Google sign-in, security, and contact details.",
};

export default async function PrivacyPage() {
  return <PrivacyView />;
}
