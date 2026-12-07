"use client";
const CHANGELOG_GROUPS = [];
export function ChangelogTab() {
  return (
    <main className="-mx-4 -my-5 min-h-[calc(100vh-4rem)] bg-white px-5 py-12 sm:-mx-6 sm:px-8 sm:py-16 lg:-mx-8 lg:-my-6 lg:px-12 lg:py-20">
      <div className="mx-auto max-w-[760px]">
        <header className="border-b border-slate-200 pb-10 sm:pb-12">
          <h1 className="text-3xl font-semibold tracking-[-0.035em] text-slate-950 sm:text-4xl">Changelog</h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-slate-700">
            The latest updates and improvements to the USATII workspace.
          </p>
          <p className="mt-4 text-sm text-slate-500">{CHANGELOG_GROUPS.length ? 'Updated ' + CHANGELOG_GROUPS[0].date : 'No updates published yet.'}</p>
        </header>

        <div className="pb-20">
          {CHANGELOG_GROUPS.map((group) => (
            <section key={group.date} aria-labelledby={`changelog-${group.date.replaceAll(" ", "-")}`} className="pt-12 sm:pt-16">
              <h2 id={`changelog-${group.date.replaceAll(" ", "-")}`} className="text-2xl font-semibold tracking-[-0.025em] text-slate-950 sm:text-[28px]">
                {group.date}
              </h2>

              <div className="mt-10 space-y-12 sm:space-y-14">
                {group.entries.map((entry) => (
                  <article key={entry.title}>
                    <h3 className="text-xl font-semibold tracking-[-0.015em] text-slate-950">{entry.title}</h3>
                    <p className="mt-4 text-base leading-7 text-slate-700">{entry.summary}</p>
                    <ul className="mt-4 list-none space-y-2.5 text-base leading-7 text-slate-700">
                      {entry.details.map((detail) => (
                        <li key={detail} className="grid grid-cols-[8px_minmax(0,1fr)] items-start gap-3">
                          <span aria-hidden="true" className="mt-[11px] h-1.5 w-1.5 rounded-full bg-slate-800" />
                          <span>{detail}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>

      </div>
    </main>
  );
}
