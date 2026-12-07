import { SITE_URL, getApprovedSitemapRoutes } from "@/lib/services-seo";
import { getAllTradeRoutes } from "@/lib/trades-seo-data";
import { getAllCaseStudySlugs } from "@/lib/case-studies";
import { isHiddenPublicPath } from "./public-route-visibility";
import { roles } from "@/lib/careers/roles";
import { dartPages, dartHref } from "./dart/content";
import { publishedCapabilities } from "./capabilities/registry";
import { events } from "@/lib/events";

export function getSitemapPriority(path) {
  if (path === "/") return 1;
  if (path === "/dart") return 0.95;
  if (path.startsWith("/dart/")) return 0.9;
  if (path === "/construction" || path === "/emergency-management") return 0.95;
  if (path === "/software/software-waste-audit") return 0.95;
  if (path.startsWith("/software/")) return 0.9;
  if (path === "/services") return 0.92;
  if (path.startsWith("/services/")) return 0.88;
  if (path === "/case-studies/rebuildit-inc") return 0.9;
  if (path === "/case-studies") return 0.85;
  if (path.startsWith("/case-studies/")) return 0.85;
  if (path === "/sitemap") return 0.7;
  return 0.8;
}

export async function getCanonicalSitemapPaths() {
  const caseStudySlugs = await getAllCaseStudySlugs();
  const caseStudyRoutes = [
    "/case-studies",
    "/case-studies/rebuildit-inc",
    ...caseStudySlugs.map((slug) => `/case-studies/${slug}`),
  ];

  const routes = new Set([
    ...getApprovedSitemapRoutes(),
    ...getAllTradeRoutes(),
    ...caseStudyRoutes,
    "/emergency-management",
    "/software/enterprise-ai",
    "/resources",
    ...publishedCapabilities.map(({ href }) => href),
    ...dartPages.map(({ slug }) => dartHref(slug)),
    "/documentation",
    "/documentation/bootcamp",
    "/news",
    "/news/how-usatii-approaches-custom-software",
    "/news/introducing-usatii-for-construction",
    "/news/introducing-dart",
    "/news/the-age-of-automation-is-among-us",
    "/news/building-better-intelligence-tools-for-communication",
    "/news/introducing-digital-business-cards",
    "/social-impact",
    "/careers",
    "/careers/roles",
    ...roles.map(({ slug }) => `/careers/roles/${slug}`),
    "/events",
    ...events.map(({ slug }) => `/events/${slug}`),
    "/vlad-usatii",
    "/vlad-usatii/your-company-should-do-the-least-work-possible",
    "/sitemap",
  ]);

  return Array.from(routes).filter((path) => !isHiddenPublicPath(path)).sort();
}

export async function getCanonicalSitemapEntries() {
  const now = new Date();
  const paths = await getCanonicalSitemapPaths();

  return paths.map((path) => ({
    url: `${SITE_URL}${path}`,
    lastModified: now,
    changeFrequency: path === "/" ? "daily" : "weekly",
    priority: getSitemapPriority(path),
  }));
}
