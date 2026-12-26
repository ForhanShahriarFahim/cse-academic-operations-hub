import Link from "next/link";
import type { ReactNode } from "react";
import { DEFAULT_INSTITUTION_HEADER } from "@/lib/institution-profile";
import { loadInstitutionHeader } from "@/lib/institution-store";

const CONTACT_EMAIL = "dfahim432@gmail.com";
const EFFECTIVE_DATE = "26 December 2026";

type PublicPageKey = "about" | "privacy" | "terms";

const NAV_ITEMS: { key: PublicPageKey; href: string; label: string }[] = [
  { key: "about", href: "/about", label: "About" },
  { key: "privacy", href: "/privacy", label: "Privacy" },
  { key: "terms", href: "/terms-of-use", label: "Terms" },
];

/** PUB-03 D-4: footer links on public routine pages, always omitted from prints. */
export function PublicInfoFooter({ maxWidthClass = "max-w-7xl" }: { maxWidthClass?: string }) {
  return (
    <footer className="no-print border-t border-[var(--color-line)]">
      <div className={`mx-auto flex ${maxWidthClass} flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-4 text-[13px] text-muted`}>
        <span>
          Operated independently by Forhan Shahriar Fahim ·{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-[var(--color-pine)] underline underline-offset-2">
            {CONTACT_EMAIL}
          </a>
        </span>
        <nav aria-label="Portal information" className="flex flex-wrap gap-x-4 gap-y-1">
          {NAV_ITEMS.map((item) => (
            <Link key={item.key} href={item.href} className="text-[var(--color-pine)] underline underline-offset-2">
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}

async function PublicInfoShell({ active, children }: { active: PublicPageKey; children: ReactNode }) {
  let institution = DEFAULT_INSTITUTION_HEADER;
  try {
    institution = await loadInstitutionHeader();
  } catch {
    /* keep defaults when database is unavailable */
  }

  return (
    <div className="paper-grain flex min-h-screen flex-col print:block">
      <a href="#main" className="skip-link">Skip to content</a>

      <header className="on-ink bg-[var(--color-ink)] text-[#e9ece8]">
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center gap-x-8 gap-y-3 px-4 py-4 sm:px-8 lg:px-12">
          <Link href="/" className="flex min-w-0 items-center gap-3 rounded-sm">
            {institution.logoUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
              <img
                src={institution.logoUrl}
                alt=""
                className="h-8 w-8 shrink-0 rounded-md bg-white/95 object-contain p-0.5"
              />
            ) : null}
            <span className="min-w-0">
              <strong className="font-display block text-[18px] font-semibold leading-tight text-white">
                {institution.portalTitle}
              </strong>
              <span className="block text-[13px] text-[#aeb7b1]">{institution.departmentName}</span>
            </span>
          </Link>

          <nav aria-label="Public pages" className="flex w-full flex-wrap gap-x-5 gap-y-1 text-[14.5px] md:ml-auto md:w-auto">
            {NAV_ITEMS.map((item) => {
              const current = item.key === active;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  className={`border-b py-1.5 transition-colors ${
                    current
                      ? "border-[#f0c98a] font-medium text-white"
                      : "border-transparent text-[#f0c98a] hover:text-white"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1080px] flex-1 px-4 pb-16 pt-7 outline-none sm:px-8 sm:pt-10 lg:px-12 lg:pt-14"
      >
        {children}
      </main>

      <footer className="no-print border-t border-[var(--color-line)]">
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-4 text-[14px] text-muted sm:px-8 lg:px-12">
          <span>
            Operated independently by Forhan Shahriar Fahim ·{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-[var(--color-pine)] underline underline-offset-2">
              {CONTACT_EMAIL}
            </a>
          </span>
          <nav aria-label="Footer pages" className="flex flex-wrap gap-x-5 gap-y-1">
            {NAV_ITEMS.map((item) => (
              <Link key={item.key} href={item.href} className="text-[var(--color-pine)] underline underline-offset-2">
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}

/** PUB-03: public About page (also served at `/` for signed-out visitors per D-4). */
export async function AboutView() {
  return (
    <PublicInfoShell active="about">
      <h1 className="font-display max-w-[20ch] text-[clamp(2rem,5vw,3rem)] font-medium leading-[1.1] tracking-[-0.01em]">
        Class routine and academic operations in one place
      </h1>
      <p className="mt-3 max-w-[58ch] text-[17.5px] leading-[1.65] text-ink-2">
        This portal is an independent software project created and operated by Forhan Shahriar Fahim for Computer Science &amp; Engineering academic operations at Pundra University of Science &amp; Technology. It is not an official website of the university or the department. Anyone can read the published class routine; invited staff sign in to do their work.
      </p>

      <div className="mt-7 flex flex-wrap gap-3">
        <Link
          href="/public/routine"
          className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-[var(--color-pine)] px-5 text-[15px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
        >
          See the class routine
        </Link>
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-sheet px-5 text-[15px] font-semibold text-[var(--color-pine)] hover:bg-wash"
        >
          Staff sign-in
        </Link>
      </div>

      <div className="mt-10 grid border-t border-[var(--color-line)] md:grid-cols-2 md:gap-x-12">
        <section className="border-b border-[var(--color-line-soft)] py-5">
          <h2 className="font-display text-[19px] font-medium leading-snug">Class routine</h2>
          <p className="mt-1 text-[15.5px] leading-relaxed text-ink-2">
            Plan the term’s classes, find clashes, and publish an immutable routine after approval.
          </p>
        </section>
        <section className="border-b border-[var(--color-line-soft)] py-5">
          <h2 className="font-display text-[19px] font-medium leading-snug">Attendance</h2>
          <p className="mt-1 text-[15.5px] leading-relaxed text-ink-2">
            Take roll-calls for each class and calculate attendance marks.
          </p>
        </section>
        <section className="border-b border-[var(--color-line-soft)] py-5">
          <h2 className="font-display text-[19px] font-medium leading-snug">Teaching load</h2>
          <p className="mt-1 text-[15.5px] leading-relaxed text-ink-2">
            Record who teaches what, extra classes, and honorarium claims.
          </p>
        </section>
        <section className="border-b border-[var(--color-line-soft)] py-5">
          <h2 className="font-display text-[19px] font-medium leading-snug">Leave, tasks and certificates</h2>
          <p className="mt-1 text-[15.5px] leading-relaxed text-ink-2">
            Apply for leave, assign duties, and issue printable certificates.
          </p>
        </section>
      </div>

      <section className="mt-10 max-w-[66ch] space-y-3 text-[16px] leading-[1.65]">
        <h2 className="font-display text-[22px] font-medium leading-snug">
          Why the portal asks for a Google account
        </h2>
        <p>
          Invited staff can sign in with Google instead of a password. The portal then receives your name, email address and profile picture from Google, and uses them only to recognise your account. It never asks for access to your Gmail, Drive, contacts or calendar. Your account must first be created by the portal’s administrator — there is no public sign-up.
        </p>
        <p>
          Students and visitors do not need an account to view the published routine. The{" "}
          <Link href="/privacy" className="text-[var(--color-pine)] underline underline-offset-[0.2em]">
            privacy page
          </Link>{" "}
          explains what the portal keeps about people and how it is protected.
        </p>
      </section>
    </PublicInfoShell>
  );
}

const PRIVACY_TOC = [
  { id: "p1", label: "Who runs the portal" },
  { id: "p2", label: "What everyone can see" },
  { id: "p3", label: "What the portal keeps" },
  { id: "p4", label: "Google sign-in" },
  { id: "p5", label: "Who can see it" },
  { id: "p6", label: "Companies used" },
  { id: "p7", label: "How it is protected" },
  { id: "p8", label: "How long it is kept" },
  { id: "p9", label: "Your choices" },
  { id: "p10", label: "Changes" },
];

const KEPT_ROWS: [string, string][] = [
  ["Teachers", "Name, designation, department, email, mobile number, classes, teaching load, extra classes and payments"],
  ["Leave", "Dates, type, reason, decision, and any file attached to the application"],
  ["Students", "Student ID, name, batch, department, mobile number if given, course enrolment, attendance and attendance marks"],
  ["Certificates", "The recipient’s name and ID, and what the certificate says"],
  ["Staff with an account", "Name, email, role, tasks and duties, when you last signed in, and a history of the changes you make"],
  ["Your sign-in", "One cookie that keeps you signed in, your device’s browser type and internet address. A password is stored only in scrambled form"],
];

/** PUB-03: public Privacy policy page. */
export async function PrivacyView() {
  return (
    <PublicInfoShell active="privacy">
      <h1 className="font-display max-w-[20ch] text-[clamp(2rem,5vw,3rem)] font-medium leading-[1.1] tracking-[-0.01em]">
        Privacy
      </h1>
      <p className="mt-3 max-w-[58ch] text-[17.5px] leading-[1.65] text-ink-2">
        What this portal keeps about teachers, staff and students, why, who can see it, and how to ask for a change.
      </p>
      <p className="mt-3 text-[13.5px] text-muted">In force from {EFFECTIVE_DATE}</p>

      <div className="mt-10 grid border-t border-[var(--color-line)] pt-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-x-12 print:block">
        <nav
          aria-label="On this page"
          className="no-print mb-6 border-b border-[var(--color-line)] pb-4 text-[14px] md:sticky md:top-5 md:mb-0 md:self-start md:border-b-0 md:pb-0"
        >
          <ol className="space-y-1 sm:columns-2 sm:gap-6 md:columns-1">
            {PRIVACY_TOC.map((item) => (
              <li key={item.id} className="break-inside-avoid">
                <a href={`#${item.id}`} className="block py-1 text-ink-2 hover:text-[var(--color-pine)] hover:underline">
                  {item.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 max-w-[66ch] space-y-9 text-[16px] leading-[1.65]">
          <section id="p1" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Who runs the portal</h2>
            <p>
              This portal is an independent software project created and operated by Forhan Shahriar Fahim for Computer Science &amp; Engineering academic operations at Pundra University of Science &amp; Technology. It is not an official service of the university or the department. For any question or request about your information, write to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="break-words text-[var(--color-pine)] underline underline-offset-[0.2em]">
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>

          <section id="p2" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">What everyone can see</h2>
            <p>
              The published class routine is open to anyone, without signing in. It shows courses, times, rooms and batches. When an approved routine version includes public contacts, it may also show:
            </p>
            <ul className="list-disc space-y-1.5 pl-5 marker:text-[var(--color-gold)]">
              <li>teachers’ names, short codes and designations, and any mobile numbers or email addresses approved for publication;</li>
              <li>class representatives’ names and batches, and their mobile numbers if approved;</li>
              <li>the names, roles and contact numbers listed for questions about the routine.</li>
            </ul>
            <p>
              Search engines are asked not to list the official contacts page. Anyone who has the direct link can still open it.
            </p>
          </section>

          <section id="p3" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">What the portal keeps</h2>
            <table className="w-full table-fixed border-collapse text-[14.5px] leading-relaxed">
              <thead>
                <tr>
                  <th scope="col" className="w-[36%] border-b-2 border-[var(--color-pine)] py-2 pr-3 text-left text-[13px] font-semibold">
                    About
                  </th>
                  <th scope="col" className="border-b-2 border-[var(--color-pine)] py-2 text-left text-[13px] font-semibold">
                    Information
                  </th>
                </tr>
              </thead>
              <tbody>
                {KEPT_ROWS.map(([about, info]) => (
                  <tr key={about}>
                    <th scope="row" className="break-words border-t border-[var(--color-line-soft)] py-2.5 pr-3 text-left align-top font-semibold">
                      {about}
                    </th>
                    <td className="break-words border-t border-[var(--color-line-soft)] py-2.5 align-top">
                      {info}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              This information is used solely to run class scheduling, attendance, leave, teaching load, payments and certificates inside the portal. The portal has no advertising, no third-party analytics and no visitor tracking. Information about people is never sold.
            </p>
          </section>

          <section id="p4" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Google sign-in</h2>
            <p>
              If you choose <strong>Continue with Google</strong>, Google sends the portal your name, email address, profile picture, and a code that identifies your Google account. The portal uses them only to check that you have an invited account here and to sign you in. It stores them with your account, together with the technical sign-in keys Google issues. The picture is not shown anywhere.
            </p>
            <p>
              The portal does not ask for access to your Gmail, Drive, contacts or calendar. It does not pass information from Google to anyone except the hosting companies named below, and does not use it for advertising or to train AI models. You can remove the portal’s access at any time in your{" "}
              <a
                href="https://myaccount.google.com/connections"
                className="text-[var(--color-pine)] underline underline-offset-[0.2em]"
              >
                Google account
              </a>
              .
            </p>
          </section>

          <section id="p5" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Who can see it</h2>
            <p>
              Apart from the published routine, only people with an administrator-created account can see the information, and each sees only what their assigned role allows. The reason and attachments for a leave application are shown only to the applicant and to those authorised to record, decide or manage leave. Information may also be shared if required for academic operations or by law.
            </p>
          </section>

          <section id="p6" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Companies used</h2>
            <ul className="list-disc space-y-1.5 pl-5 marker:text-[var(--color-gold)]">
              <li>
                <strong>Vercel</strong> runs the website, and <strong>Neon</strong> stores the database. Both run in Singapore, outside Bangladesh. AI training on hosted content is turned off in Vercel team settings.
              </li>
              <li>
                <strong>Google</strong> provides optional Google sign-in, and serves the fonts on these pages. To load the fonts, your browser contacts Google, which then sees your internet address.
              </li>
            </ul>
            <p>These companies may keep short technical logs of visits.</p>
          </section>

          <section id="p7" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">How it is protected</h2>
            <p>
              Connections are encrypted. Accounts are created only by the portal administrator and lock after repeated wrong passwords. Changes are recorded in an audit log with the name of the person who made them. Backups of the online database are encrypted.
            </p>
          </section>

          <section id="p8" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">How long it is kept</h2>
            <p>
              Teaching, attendance, routine and certificate records of past terms are kept as part of academic history. Nothing is deleted automatically. When someone stops using the portal, their account is closed and their past records stay.
            </p>
          </section>

          <section id="p9" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Your choices</h2>
            <p>
              Write to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="break-words text-[var(--color-pine)] underline underline-offset-[0.2em]">
                {CONTACT_EMAIL}
              </a>{" "}
              to:
            </p>
            <ul className="list-disc space-y-1.5 pl-5 marker:text-[var(--color-gold)]">
              <li>ask what the portal keeps about you;</li>
              <li>correct something that is wrong;</li>
              <li>have your mobile number or email left out of the next published routine;</li>
              <li>ask for your account to be closed, or for information to be deleted.</li>
            </ul>
            <p>
              Requests will be fulfilled wherever possible. Where past academic records such as attendance or certificates must be kept for historical integrity, you will be told.
            </p>
          </section>

          <section id="p10" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Changes</h2>
            <p>
              If this page changes, the date at the top changes too. People with an active account are informed of important changes.
            </p>
          </section>
        </div>
      </div>
    </PublicInfoShell>
  );
}

const TERMS_TOC = [
  { id: "t1", label: "About this portal" },
  { id: "t2", label: "The published routine" },
  { id: "t3", label: "Contact details" },
  { id: "t4", label: "Staff accounts" },
  { id: "t5", label: "Not allowed" },
  { id: "t6", label: "If something is wrong" },
  { id: "t7", label: "Changes and contact" },
];

/** PUB-03: public Terms of use page. */
export async function TermsView() {
  return (
    <PublicInfoShell active="terms">
      <h1 className="font-display max-w-[20ch] text-[clamp(2rem,5vw,3rem)] font-medium leading-[1.1] tracking-[-0.01em]">
        Terms of use
      </h1>
      <p className="mt-3 max-w-[58ch] text-[17.5px] leading-[1.65] text-ink-2">
        Short rules for reading the routine and for working in the portal. By using the portal you agree to them.
      </p>
      <p className="mt-3 text-[13.5px] text-muted">In force from {EFFECTIVE_DATE}</p>

      <div className="mt-10 grid border-t border-[var(--color-line)] pt-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-x-12 print:block">
        <nav
          aria-label="On this page"
          className="no-print mb-6 border-b border-[var(--color-line)] pb-4 text-[14px] md:sticky md:top-5 md:mb-0 md:self-start md:border-b-0 md:pb-0"
        >
          <ol className="space-y-1 sm:columns-2 sm:gap-6 md:columns-1">
            {TERMS_TOC.map((item) => (
              <li key={item.id} className="break-inside-avoid">
                <a href={`#${item.id}`} className="block py-1 text-ink-2 hover:text-[var(--color-pine)] hover:underline">
                  {item.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 max-w-[66ch] space-y-9 text-[16px] leading-[1.65]">
          <section id="t1" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">About this portal</h2>
            <p>
              This portal is an independent software project created and operated by Forhan Shahriar Fahim for Computer Science &amp; Engineering academic operations at Pundra University of Science &amp; Technology. It is not an official university or department website.
            </p>
          </section>

          <section id="t2" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">The published routine</h2>
            <p>
              You may read, print and share the class routine. Classes can change after it is published, so check the version and date on the page. An official notice from the department comes before what the portal shows.
            </p>
          </section>

          <section id="t3" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Contact details</h2>
            <p>
              Phone numbers and email addresses shown on a published routine are provided for questions about classes and the routine. Do not use them for advertising, do not collect them into lists, and do not pass them on for other purposes.
            </p>
          </section>

          <section id="t4" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Staff accounts</h2>
            <ul className="list-disc space-y-1.5 pl-5 marker:text-[var(--color-gold)]">
              <li>Your account is for you alone. Do not share your password or let others work under your name.</li>
              <li>Use the information you see only for authorised academic work, and keep private records confidential.</li>
              <li>Enter information that is correct. Your changes are recorded under your name.</li>
              <li>
                Tell the administrator at once (
                <a href={`mailto:${CONTACT_EMAIL}`} className="break-words text-[var(--color-pine)] underline underline-offset-[0.2em]">
                  {CONTACT_EMAIL}
                </a>
                ) if you think someone else has used your account.
              </li>
            </ul>
            <p>
              The portal administrator can limit, suspend or close an account that is misused or no longer needed.
            </p>
          </section>

          <section id="t5" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Not allowed</h2>
            <p>
              Do not try to get into parts of the portal you have no access to, disturb its working, or copy its information in bulk with automated tools.
            </p>
          </section>

          <section id="t6" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">If something is wrong</h2>
            <p>
              Reasonable effort is made to keep the portal accurate and available, but it is provided as-is without any guarantee of uninterrupted service. If you find a mistake, please write to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="break-words text-[var(--color-pine)] underline underline-offset-[0.2em]">
                {CONTACT_EMAIL}
              </a>{" "}
              so that it can be corrected.
            </p>
          </section>

          <section id="t7" className="scroll-mt-5 space-y-3">
            <h2 className="font-display text-[22px] font-medium leading-snug">Changes and contact</h2>
            <p>
              If these terms change, the date at the top changes too. Questions:{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="break-words text-[var(--color-pine)] underline underline-offset-[0.2em]">
                {CONTACT_EMAIL}
              </a>
              . The{" "}
              <Link href="/privacy" className="text-[var(--color-pine)] underline underline-offset-[0.2em]">
                privacy page
              </Link>{" "}
              explains how information about people is handled.
            </p>
          </section>
        </div>
      </div>
    </PublicInfoShell>
  );
}
