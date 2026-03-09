import { ensureDatabase } from "@/lib/db";
import { getStudySnapshot } from "@/lib/study";

async function main() {
  await ensureDatabase();
  const snapshot = await getStudySnapshot();
  console.log(
    JSON.stringify(
      {
        totalCards: snapshot.stats.totalCards,
        dueNow: snapshot.stats.dueNow,
        newAvailable: snapshot.stats.newAvailable,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
