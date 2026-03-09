import { readFile } from "node:fs/promises";

import { upsertCards } from "@/lib/study";
import { parseWordMeaningsWithNotes } from "@/lib/phrase-analysis";
import type { UpsertCardInput } from "@/lib/types";
import { slugifyCardId } from "@/lib/utils";

const defaultSourceUrl =
  "https://raw.githubusercontent.com/nachocab/words-by-frequency/master/french.txt";

function parseArgs() {
  const args = process.argv.slice(2);
  let source = defaultSourceUrl;
  let limit = 2000;
  let replace = true;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--source") {
      const value = args[index + 1];
      if (!value) {
        throw new Error("--source requires a URL or file path.");
      }
      source = value;
      index += 1;
      continue;
    }

    if (arg === "--limit") {
      const value = args[index + 1];
      if (!value) {
        throw new Error("--limit requires a number.");
      }
      limit = Number(value);
      index += 1;
      continue;
    }

    if (arg === "--no-replace") {
      replace = false;
    }
  }

  return { source, limit, replace };
}

async function loadSource(source: string): Promise<string> {
  if (/^https?:\/\//i.test(source)) {
    const response = await fetch(source);

    if (!response.ok) {
      throw new Error(`Failed to fetch source: ${response.status} ${response.statusText}`);
    }

    return response.text();
  }

  return readFile(source, "utf8");
}

function buildUniqueId(base: string, rank: number, seen: Set<string>) {
  const slug = slugifyCardId(base) || `card-${rank}`;

  if (!seen.has(slug)) {
    seen.add(slug);
    return slug;
  }

  const unique = `${slug}-${rank}`;
  seen.add(unique);
  return unique;
}

function parseCsvDeck(text: string, source: string, limit: number): UpsertCardInput[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const header = lines[0]?.split(",").map((column) => column.trim()) ?? [];
  const frenchIndex = header.indexOf("french");

  if (frenchIndex === -1) {
    return [];
  }

  const seen = new Set<string>();
  const rows: UpsertCardInput[] = [];

  for (const line of lines.slice(1)) {
    if (rows.length >= limit) {
      break;
    }

    const values = line.split(",").map((value) => value.trim());
    const french = values[frenchIndex];

    if (!french) {
      continue;
    }

    const rank = rows.length + 1;
    const idIndex = header.indexOf("id");
    const englishIndex = header.indexOf("english");
    const exampleFrIndex = header.indexOf("exampleFr");
    const exampleEnIndex = header.indexOf("exampleEn");
    const visualPromptIndex = header.indexOf("visualPrompt");
    const phoneticSpellingIndex = header.indexOf("phoneticSpelling");
    const wordMeaningsWithNotesIndex = header.indexOf("wordMeaningsWithNotes");
    const notesIndex = header.indexOf("notes");
    const frequencyCountIndex = header.indexOf("frequencyCount");

    rows.push({
      id:
        idIndex >= 0 && values[idIndex]
          ? values[idIndex]
          : buildUniqueId(french, rank, seen),
      position: rank,
      french,
      english: englishIndex >= 0 ? values[englishIndex] || "" : "",
      exampleFr: exampleFrIndex >= 0 ? values[exampleFrIndex] || "" : "",
      exampleEn: exampleEnIndex >= 0 ? values[exampleEnIndex] || "" : "",
      visualPrompt: visualPromptIndex >= 0 ? values[visualPromptIndex] || "" : "",
      phoneticSpelling: phoneticSpellingIndex >= 0 ? values[phoneticSpellingIndex] || "" : "",
      wordMeaningsWithNotes:
        wordMeaningsWithNotesIndex >= 0
          ? parseWordMeaningsWithNotes(values[wordMeaningsWithNotesIndex] || "")
          : null,
      notes: notesIndex >= 0 ? values[notesIndex] || null : null,
      source,
      frequencyCount:
        frequencyCountIndex >= 0 && values[frequencyCountIndex]
          ? Number(values[frequencyCountIndex])
          : null,
      contentStatus: "pending",
      isActive: true,
    });
  }

  return rows;
}

function parseFrequencyList(text: string, source: string, limit: number): UpsertCardInput[] {
  const csvRows = parseCsvDeck(text, source, limit);
  if (csvRows.length > 0) {
    return csvRows;
  }

  const seen = new Set<string>();
  const rows: UpsertCardInput[] = [];
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    if (rows.length >= limit) {
      break;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    const frequencyMatch = trimmed.match(/^(\d+)\t(.+)$/);
    if (!frequencyMatch) {
      continue;
    }

    const french = frequencyMatch[2].trim();
    if (!/[\p{L}]/u.test(french)) {
      continue;
    }

    const rank = rows.length + 1;
    rows.push({
      id: buildUniqueId(french, rank, seen),
      position: rank,
      french,
      english: "",
      exampleFr: "",
      exampleEn: "",
      visualPrompt: "",
      source,
      frequencyCount: Number(frequencyMatch[1]),
      contentStatus: "pending",
      isActive: true,
    });
  }

  return rows;
}

async function main() {
  const { source, limit, replace } = parseArgs();
  const text = await loadSource(source);
  const cards = parseFrequencyList(text, source, limit);

  if (cards.length === 0) {
    throw new Error("No cards were parsed from the source.");
  }

  await upsertCards(cards, { deactivateMissing: replace });

  console.log(
    JSON.stringify(
      {
        imported: cards.length,
        replace,
        source,
        firstCard: cards[0]?.french ?? null,
        lastCard: cards.at(-1)?.french ?? null,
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
