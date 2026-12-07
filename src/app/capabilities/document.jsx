import Link from "next/link";
import Header from "@/app/_components/header";
import Footer from "@/app/_components/footer";
import { capabilities, publishedCapabilities } from "@/lib/capabilities/registry";
import { capabilityCategories } from "@/lib/software-capabilities";
import { DartNavigation } from "../dart/navigation";
import { SectionHeading } from "../dart/motion";
import styles from "../dart/dart.module.css";

const navPages = capabilities.map(({ slug, group, title, href, sections }) => ({
  slug, group, title, href,
  sections: sections.map(({ id, title }) => ({ id, title })),
}));

export default function CapabilityDocument({ page }) {
  const siblings = page.indexable ? publishedCapabilities : capabilities;
  const position = siblings.indexOf(page);
  const previous = siblings[position - 1];
  const next = siblings[position + 1];

  return <div className={styles.root}>
    <Header />
    <a className={styles.skipLink} href="#capability-content">Skip to capability content</a>
    <div className={styles.layout}>
      <DartNavigation
        pages={navPages}
        groups={capabilityCategories}
        current={page.slug}
        label="Capability documentation"
        browseLabel="Explore capabilities"
        homeHref="/resources"
        homeLabel={<span className="text-lg font-medium tracking-tight">Capabilities</span>}
        navigationId="capability-navigation"
        prefetch={false}
      />
      <main id="capability-content" className={styles.main}>
        <header className={styles.pageHeader}>
          <h1>{page.title}</h1>
          <p>{page.description}</p>
        </header>
        <article className={styles.article}>
          {page.sections.map(({ id, title, paragraphs, rows }) => <section key={id} id={id} className={styles.section}>
            <SectionHeading id={id}>{title}</SectionHeading>
            {paragraphs?.map((paragraph, index) => <p key={index}>
              {typeof paragraph === "string" ? paragraph : paragraph.map((part) =>
                typeof part === "string" ? part : <Link key={part.href} href={part.href}>{part.label}</Link>,
              )}
            </p>)}
            {id === "workflow" && page.figure && <figure className={styles.figure}>
              <div className={styles.learningFigureScroll} tabIndex={0} role="region" aria-label="Workflow diagram">
                <img className={styles.learningWorkflow} src={page.figure.src} alt={page.figure.alt} width={page.figure.width} height={page.figure.height} />
              </div>
              <figcaption>{page.figure.caption}</figcaption>
            </figure>}
            {rows && <div className={styles.tableScroll}>
              <table>
                <thead><tr><th scope="col">Layer</th><th scope="col">Responsibility</th></tr></thead>
                <tbody>{rows.map(([label, detail]) => <tr key={label}><th scope="row">{label}</th><td>{detail}</td></tr>)}</tbody>
              </table>
            </div>}
          </section>)}
        </article>
        <nav className={styles.pagination} aria-label="Documentation pages">
          <Link href={previous?.href ?? "/resources"}><span><small>{previous ? "Previous" : "Catalog"}</small>{previous?.title ?? "All capabilities"}</span></Link>
          {next && <Link href={next.href}><span><small>Next</small>{next.title}</span></Link>}
        </nav>
      </main>
    </div>
    <Footer />
  </div>;
}
