import { notFound } from "next/navigation";
import CapabilityDocument from "../document";
import { capabilities, getCapability } from "@/lib/capabilities/registry";
import { buildPageMetadata } from "@/lib/trades-page-utils";

export const dynamicParams = false;

export function generateStaticParams() {
  return capabilities.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const page = getCapability(slug);
  if (!page) notFound();

  return {
    ...buildPageMetadata({ title: page.title, description: page.description, path: page.href }),
    robots: { index: page.indexable, follow: true },
  };
}

export default async function CapabilityPage({ params }) {
  const { slug } = await params;
  const page = getCapability(slug);
  if (!page) notFound();

  return <CapabilityDocument page={page} />;
}
