import type { Metadata } from "next";
import { AboutView } from "@/components/public-info-pages";
import { buildPublicPageMetadata } from "@/lib/site-metadata";

export const dynamic = "force-dynamic";
export const metadata: Metadata = buildPublicPageMetadata({
  title: "About",
  description: "About the Pundra Academic Operations Portal, published class routines, and optional Google sign-in for invited staff.",
  path: "/about",
});

export default async function AboutPage() {
  return <AboutView />;
}
