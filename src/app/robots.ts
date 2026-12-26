import type { MetadataRoute } from "next";
import { buildRobotsRules } from "@/lib/site-metadata";

export default function robots(): MetadataRoute.Robots {
  return buildRobotsRules();
}
