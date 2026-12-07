import { capabilityCategories, softwareCapabilities } from "../software-capabilities";
import guides from "./guides.json";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isSlug = (value) => typeof value === "string" && slugPattern.test(value);
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const indexBy = (entries, key) => new Map(entries.map((entry) => [entry[key], entry]));
const catalogById = indexBy(softwareCapabilities, "id");
const guidesById = indexBy(guides, "id");

function requireContent(condition, message) {
  if (!condition) throw new Error(`Capability registry: ${message}`);
}

requireContent(catalogById.size === softwareCapabilities.length, "duplicate catalog ID");
requireContent(guidesById.size === guides.length, "duplicate guide ID");

export const capabilities = softwareCapabilities.map(({ id, title, category, summary, architecture }) => {
  const guide = guidesById.get(id);
  requireContent(isSlug(id), `invalid slug for ${id}`);
  requireContent(capabilityCategories.includes(category), `unknown category for ${id}`);
  requireContent(isText(title) && isText(summary) && architecture.every(({ label, detail }) =>
    isText(label) && isText(detail)), `incomplete catalog entry for ${id}`);

  return {
    id,
    slug: id,
    href: `/capabilities/${id}`,
    title,
    group: category,
    summary,
    description: guide?.description ?? summary,
    sections: guide?.sections ?? [{ id: "architecture", title: "Architecture", rows: architecture.map(({ label, detail }) => [label, detail]) }],
    figure: guide?.figure,
    indexable: Boolean(guide),
  };
});

const bySlug = indexBy(capabilities, "slug");

const figurePaths = new Set();
for (const { id, description, sections, figure } of guides) {
  requireContent(catalogById.has(id) && isText(description), `invalid guide for ${id}`);
  requireContent(Array.isArray(sections), `missing sections for ${id}`);
  const sectionIds = new Set(sections.map((section) => section.id));
  requireContent(sectionIds.size === sections.length && ["workflow", "implementation", "limitations", "verification"].every((sectionId) =>
    sectionIds.has(sectionId)), `missing or duplicate sections for ${id}`);
  requireContent(figure?.src === `/capabilities/${id}.svg` &&
    !figurePaths.has(figure.src) && isText(figure.alt) && isText(figure.caption) &&
    Number.isInteger(figure.width) && figure.width > 0 && Number.isInteger(figure.height) && figure.height > 0,
  `invalid figure for ${id}`);
  figurePaths.add(figure.src);

  for (const { id: sectionId, title, paragraphs } of sections) {
    requireContent(isSlug(sectionId) && isText(title) && Array.isArray(paragraphs) &&
      paragraphs.length > 0, `incomplete section ${id}/${sectionId}`);
    for (const paragraph of paragraphs) {
      if (isText(paragraph)) continue;
      requireContent(Array.isArray(paragraph) && paragraph.length > 0, `empty paragraph in ${id}/${sectionId}`);
      for (const part of paragraph) {
        if (isText(part)) continue;
        const { label, href } = part ?? {};
        requireContent(isText(label) && typeof href === "string" &&
          ((href.startsWith("/") && !href.startsWith("//")) || href.startsWith("https://")),
        `invalid link in ${id}/${sectionId}`);
        if (href.startsWith("/capabilities/")) {
          const [target, anchor] = href.slice("/capabilities/".length).split("#");
          const destination = bySlug.get(target);
          requireContent(destination && (!anchor || destination.sections.some((section) => section.id === anchor)),
            `unknown destination ${href}`);
        }
      }
    }
  }
}

export const publishedCapabilities = capabilities.filter(({ indexable }) => indexable);
export const getCapability = (slug) => bySlug.get(slug);
