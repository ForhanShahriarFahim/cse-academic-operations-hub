/**
 * WEB-POLISH-01: Pure, database-free metadata helpers and crawler rules shared
 * by the root layout, public pages, and `src/app/robots.ts`.
 */
import type { Metadata, MetadataRoute } from "next";

export const SITE_NAME = "Pundra Academic Operations Portal";
export const SITE_DESCRIPTION =
  "Published class routines and academic operations for the Department of Computer Science & Engineering at Pundra University of Science & Technology.";
export const OG_IMAGE_ALT =
  "Pundra Academic Operations Portal — published class routines and academic operations for the Department of Computer Science & Engineering at Pundra University of Science & Technology.";

const SHARED_OG_IMAGE = {
  url: "/opengraph-image.png",
  width: 1200,
  height: 630,
  alt: OG_IMAGE_ALT,
  type: "image/png",
} as const;

const DEFAULT_ORIGIN = "http://localhost:3000";

function parseOrigin(raw: string | undefined, defaultScheme?: "https"): URL | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate =
    defaultScheme && !/^https?:\/\//i.test(trimmed)
      ? `${defaultScheme}://${trimmed}`
      : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return new URL(parsed.origin);
  } catch {
    return null;
  }
}

/**
 * Resolve the canonical origin used by Next.js `metadataBase` so relative
 * OpenGraph and Twitter URLs expand to absolute HTTPS links in production
 * and staging while never crashing local builds on empty or invalid env values.
 */
export function resolveMetadataBase(
  env: Record<string, string | undefined> = process.env,
): URL {
  return (
    parseOrigin(env.BETTER_AUTH_URL)
    ?? parseOrigin(env.VERCEL_PROJECT_PRODUCTION_URL, "https")
    ?? parseOrigin(env.VERCEL_URL, "https")
    ?? new URL(DEFAULT_ORIGIN)
  );
}

/**
 * Build page metadata for public routes while preserving shared OpenGraph
 * siteName/type/locale and Twitter card settings alongside Next.js's
 * file-based `opengraph-image.png`.
 */
export function buildPublicPageMetadata(input: {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
}): Metadata {
  const fullTitle = `${input.title} — ${SITE_NAME}`;
  return {
    title: input.title,
    description: input.description,
    openGraph: {
      type: "website",
      locale: "en_US",
      siteName: SITE_NAME,
      title: fullTitle,
      description: input.description,
      url: input.path,
      images: [SHARED_OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description: input.description,
      images: [SHARED_OG_IMAGE],
    },
    ...(input.noindex ? { robots: { index: false, follow: false } } : {}),
  };
}

/**
 * WEB-POLISH-01 D-3 crawler rules:
 * - Allow public informational pages, `/public/routine`, static assets, and `/api/institution/logo/`.
 * - Keep `/public/routine/official` crawlable so search engines read its `X-Robots-Tag: noindex`
 *   header (DEP-01C D-6) and HTML `noindex, nofollow` meta tag instead of indexing a bare URL.
 * - Disallow `/public/routine/export`, `/api/` (other than logos), auth gates, and staff sections.
 */
export function buildRobotsRules(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      // `/terms-of-use` must be listed explicitly because `Disallow: /terms` is a prefix match (RFC 9309).
      allow: ["/", "/terms-of-use", "/api/institution/logo/"],
      disallow: [
        "/public/routine/export",
        "/api/",
        "/login",
        "/set-password",
        "/forbidden",
        "/routine",
        "/teachers",
        "/rooms",
        "/batches",
        "/courses",
        "/terms",
        "/students",
        "/attendance",
        "/workload",
        "/extra-load",
        "/leave",
        "/tasks",
        "/duties",
        "/my-day",
        "/my-routine",
        "/od",
        "/conflicts",
        "/publications",
        "/certificates",
        "/settings",
        "/access",
        "/account",
      ],
    },
  };
}
