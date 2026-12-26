import type { Metadata } from "next";
import { TermsView } from "@/components/public-info-pages";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Terms of use",
  description: "Terms of use for reading the published routine and using staff accounts in the CSE Academic Operations Portal.",
};

export default async function TermsOfUsePage() {
  return <TermsView />;
}
