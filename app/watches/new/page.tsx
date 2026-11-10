import { WatchCreator } from "@/components/WatchCreator";
import { parseSourceStems } from "@/lib/source-restriction";

export default async function NewWatchPage({
  searchParams,
}: {
  searchParams: Promise<{ input?: string; sources?: string }>;
}) {
  const params = await searchParams;
  const initialInput = params.input?.trim() ?? "";
  const initialSources = params.sources
    ? parseSourceStems(params.sources, { keepPath: true })
    : [];

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page">
        <WatchCreator
          initialInput={initialInput}
          initialSources={initialSources}
        />
      </div>
    </main>
  );
}
