import { StudyExperience } from "@/components/study-experience";
import { getStudySnapshot } from "@/lib/study";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  try {
    const snapshot = await getStudySnapshot();

    return <StudyExperience initialSnapshot={snapshot} />;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown startup failure";

    return (
      <main className="setup-shell">
        <div className="setup-panel">
          <span className="eyebrow">Setup Check</span>
          <h1>Neon French Anki needs its server wiring.</h1>
          <p>{message}</p>
          <p>
            Confirm `TURSO_URL`, `TURSO_TOKEN`, `OPENAI_API_KEY`,
            `ELEVENLABS_API_KEY`, and `GEMINI_API_KEY` in your local
            environment, then refresh.
          </p>
        </div>
      </main>
    );
  }
}
