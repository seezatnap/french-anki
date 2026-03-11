import { readdir, rm } from "node:fs/promises";
import path from "node:path";

import { getAssetUrls } from "@/lib/assets";
import { ensureDatabase, getDb } from "@/lib/db";
import {
  hasInformalSecondPerson,
  rewriteInformalExampleToFormal,
} from "@/lib/formal-second-person";

type CardExampleRow = {
  id: string;
  example_fr: string;
};

async function removeSentenceAudioFiles(cardId: string) {
  const { sentenceAudioUrl } = getAssetUrls(cardId);
  const sentenceAudioPath = path.join(process.cwd(), "public", sentenceAudioUrl);
  const sentenceAudioDirectory = path.dirname(sentenceAudioPath);
  const currentFileName = path.basename(sentenceAudioPath);

  await rm(sentenceAudioPath, { force: true });

  const directoryEntries = await readdir(sentenceAudioDirectory);
  const legacyFiles = directoryEntries.filter(
    (entry) => entry !== currentFileName && entry.startsWith(`${cardId}.`),
  );

  await Promise.all(
    legacyFiles.map((entry) =>
      rm(path.join(sentenceAudioDirectory, entry), { force: true }),
    ),
  );
}

async function main() {
  await ensureDatabase();

  const db = getDb();
  const result = await db.execute(`
    SELECT id, example_fr
    FROM cards
    WHERE example_fr <> ''
    ORDER BY position
  `);
  const rows = result.rows as unknown as CardExampleRow[];
  const nowIso = new Date().toISOString();
  const updatedCards: string[] = [];
  const unresolvedCards: string[] = [];

  for (const row of rows) {
    if (!hasInformalSecondPerson(row.example_fr)) {
      continue;
    }

    const formalExample = rewriteInformalExampleToFormal(row.example_fr);

    if (!formalExample) {
      unresolvedCards.push(row.id);
      continue;
    }

    await db.execute({
      sql: `
        UPDATE cards
        SET
          example_fr = ?,
          phonetic_spelling = '',
          word_meanings_with_notes = '[]',
          content_status = 'pending',
          content_error = NULL,
          content_updated_at = NULL,
          updated_at = ?
        WHERE id = ?
      `,
      args: [formalExample, nowIso, row.id],
    });

    await removeSentenceAudioFiles(row.id);

    updatedCards.push(row.id);
  }

  if (unresolvedCards.length > 0) {
    throw new Error(
      `Could not formalize ${unresolvedCards.length} cards: ${unresolvedCards.join(", ")}`,
    );
  }

  console.log(
    JSON.stringify(
      {
        updated: updatedCards.length,
        cardIds: updatedCards,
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
