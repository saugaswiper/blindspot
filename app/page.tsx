import { Suspense } from "react";
import { TopicInput } from "@/components/TopicInput";
import { NavBar } from "@/components/NavBar";
import { OnboardingTour, TourRestartButton } from "@/components/OnboardingTour";
import { HeroSourceLogos } from "@/components/HeroSourceLogos";
import { FieldExplorer } from "@/components/FieldExplorer";
import { CorpusUpload } from "@/components/CorpusUpload";
import { DotPattern } from "@/components/magicui/dot-pattern";
import { SafeBorderBeam } from "@/components/magicui/safe";

export default function HomePage() {
  return (
    <main className="min-h-screen" style={{ background: "var(--background)", color: "var(--foreground)" }}>
      <NavBar />

      {/* Hero */}
      <section
        className="relative overflow-hidden"
        style={{ background: "var(--brand-surface)", color: "var(--on-brand)" }}
      >
        {/* Subtle grain texture overlay */}
        <div
          className="absolute inset-0 opacity-[0.03] pointer-events-none"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E")`,
            backgroundRepeat: "repeat",
            backgroundSize: "128px",
          }}
        />

        {/* Magic UI dot pattern (static, decorative), fading out toward the copy */}
        <DotPattern
          aria-hidden="true"
          width={22}
          height={22}
          cr={1.1}
          className="pointer-events-none absolute inset-0 [mask-image:radial-gradient(520px_circle_at_82%_35%,white,transparent)]"
          style={{ color: "var(--on-brand)", opacity: 0.22 }}
        />
        <div className="relative max-w-4xl mx-auto px-6 pt-16 pb-20 sm:pt-24 sm:pb-28">
          {/* Main headline — serif, editorial, large */}
          <h1
            className="font-serif text-4xl sm:text-5xl lg:text-6xl leading-[1.1] mb-6 max-w-3xl"
            style={{ color: "var(--on-brand)" }}
            suppressHydrationWarning
          >
            Find the systematic review{" "}
            {/* design 006 L2: literal is the on-dark gold (= dark --accent); the hero is an
                always-navy island, so this is theme-independent by design (verified ≈5.5:1 on navy). */}
            <em className="not-italic" style={{ color: "#c49a2e" }}>
              no one&apos;s written yet
            </em>
          </h1>

          <p className="text-base sm:text-lg leading-relaxed max-w-xl mb-8" style={{ color: "var(--on-brand)", opacity: 0.8 }}>
            Search existing literature, score feasibility, and surface the specific
            systematic review topics most worth writing — in minutes, not weeks.
          </p>

          {/* Source logos — client component with favicon + text fallback */}
          <div>
            <p
              className="text-[10px] font-semibold tracking-[0.18em] uppercase mb-3"
              style={{ color: "var(--on-brand)", opacity: 0.35 }}
            >
              Searches across
            </p>
            <HeroSourceLogos />
          </div>
        </div>
      </section>

      {/* Search + Field Explorer — side by side, floating below hero */}
      <section className="max-w-6xl mx-auto px-4 -mt-8 pb-16 relative z-10">
        {/* Main entry (brief 020): upload a database export */}
        <div
          id="upload"
          className="relative overflow-hidden rounded-xl p-6 sm:p-8 mb-6"
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            boxShadow: "0 4px 24px rgba(0,0,0,0.08), 0 1px 4px rgba(0,0,0,0.04)",
          }}
        >
          <CorpusUpload />
          <SafeBorderBeam size={140} duration={12} borderWidth={1.5} colorFrom="var(--accent)" colorTo="var(--brand)" />
        </div>

        <p className="text-xs font-medium tracking-[0.18em] uppercase mb-3 mt-2" style={{ color: "var(--muted)" }}>
          Or start from a topic
        </p>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">

          {/* Left: search */}
          <div>
            <div
              className="rounded-xl p-6 sm:p-8"
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                boxShadow: "0 4px 24px rgba(0,0,0,0.08), 0 1px 4px rgba(0,0,0,0.04)",
              }}
            >
              <Suspense fallback={<div className="h-24 rounded-lg animate-pulse" style={{ background: "var(--surface-2)" }} />}>
                <TopicInput />
              </Suspense>
            </div>
          </div>

          {/* Right: field explorer — min-h matches the search card at rest; grows freely when results load */}
          <div
            className="rounded-xl p-6 sm:p-8 min-h-[300px]"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 4px 24px rgba(0,0,0,0.08), 0 1px 4px rgba(0,0,0,0.04)",
            }}
          >
            <span className="text-xs font-medium tracking-[0.18em] uppercase" style={{ color: "var(--muted)" }}>
              Explore a research field
            </span>
            <h2 className="font-serif text-xl sm:text-2xl mt-1 mb-1 leading-snug" style={{ color: "var(--foreground)" }}>
              Not sure where to start?
            </h2>
            <p className="text-sm mb-5 leading-relaxed" style={{ color: "var(--muted)" }}>
              Enter a broad topic to surface specific review opportunities — each verified against real study counts.
            </p>
            <Suspense fallback={<div className="h-12 rounded-lg animate-pulse" style={{ background: "var(--surface-2)" }} />}>
              <FieldExplorer />
            </Suspense>
          </div>

        </div>
      </section>

      {/* How it works */}
      <section style={{ borderTop: "1px solid var(--border)", background: "var(--surface)" }}>
        <div className="max-w-4xl mx-auto px-6 py-16 sm:py-20">
          <div className="flex items-center gap-4 mb-12">
            <span className="text-xs font-medium tracking-[0.18em] uppercase" style={{ color: "var(--muted)" }}>
              How it works
            </span>
            <div className="flex-1 h-px" style={{ background: "var(--border)" }} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-10 sm:gap-12">
            {[
              {
                step: "01",
                title: "Enter your topic",
                body: "Type a broad research area or use the PICO form to describe your population, intervention, and outcome.",
              },
              {
                step: "02",
                title: "AI analyzes the evidence",
                body: "Blindspot searches existing systematic reviews, counts primary studies, and identifies six types of research gaps.",
              },
              {
                step: "03",
                title: "Get your report",
                body: "Download a PDF summary with suggested review topics, a feasibility score, and a study design recommendation.",
              },
            ].map(({ step, title, body }) => (
              <div key={step}>
                <p
                  className="font-serif text-4xl mb-4 leading-none"
                  style={{ color: "var(--accent)" }}
                >
                  {step}
                </p>
                <h3
                  className="font-semibold text-base mb-2"
                  style={{ color: "var(--foreground)" }}
                >
                  {title}
                </h3>
                <p className="text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
                  {body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer style={{ borderTop: "1px solid var(--border)" }}>
        <div
          className="max-w-5xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs"
          style={{ color: "var(--muted)" }}
        >
          <span suppressHydrationWarning>Blindspot &copy; {new Date().getFullYear()}</span>
          <div className="flex gap-5">
            <a
              href="/about"
              className="hover:opacity-100 transition-opacity"
              style={{ opacity: 0.7 }}
            >
              About &amp; Methodology
            </a>
            <a
              href="/privacy"
              className="hover:opacity-100 transition-opacity"
              style={{ opacity: 0.7 }}
            >
              Privacy
            </a>
            <TourRestartButton />
          </div>
        </div>
      </footer>

      <OnboardingTour />
    </main>
  );
}
