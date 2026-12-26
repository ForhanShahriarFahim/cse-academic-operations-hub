import type { Metadata } from "next";
import { AboutView } from "@/components/public-info-pages";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "About",
  description: "About the CSE Academic Operations Portal, published class routines, and optional Google sign-in for invited staff.",
};

export default async function AboutPage() {
  return <AboutView />;
}
