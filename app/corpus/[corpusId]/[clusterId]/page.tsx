import { NavBar } from "@/components/NavBar";
import { CorpusScreening } from "@/components/CorpusScreening";

export const metadata = { title: "Screen a topic from your upload — Blindspot" };

export default async function CorpusTopicPage({
  params,
  searchParams,
}: {
  params: Promise<{ corpusId: string; clusterId: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { corpusId, clusterId } = await params;
  const { q } = await searchParams;
  return (
    <main className="min-h-screen" style={{ background: "var(--background)", color: "var(--foreground)" }}>
      <NavBar />
      <div className="max-w-3xl mx-auto px-4 py-8">
        <CorpusScreening corpusId={corpusId} clusterId={decodeURIComponent(clusterId)} initialQuestion={q ?? ""} />
      </div>
    </main>
  );
}
