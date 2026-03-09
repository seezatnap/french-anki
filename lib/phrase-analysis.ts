import { z } from "zod";

import type { CardRecord, WordMeaningWithNote } from "@/lib/types";
import { hasMeaningfulText } from "@/lib/utils";

export const wordMeaningWithNoteSchema = z.object({
  word: z.string().trim().min(1),
  meaning: z.string().trim().min(1),
  notes: z.string().trim().min(1).nullable().optional(),
});

export const wordMeaningsWithNotesSchema = z.array(wordMeaningWithNoteSchema).min(1);

export const strictWordMeaningWithNoteSchema = z.object({
  word: z.string().trim().min(1),
  meaning: z.string().trim().min(1),
  notes: z.string().trim().min(1).nullable(),
});

export const phraseAnalysisSchema = z.object({
  phoneticSpelling: z.string().trim().min(1),
  wordMeaningsWithNotes: z.array(strictWordMeaningWithNoteSchema).min(1),
});

export function parseWordMeaningsWithNotes(
  input: string | null | undefined,
): WordMeaningWithNote[] {
  if (typeof input !== "string" || !hasMeaningfulText(input)) {
    return [];
  }

  const text = input.trim();

  try {
    const parsed = wordMeaningsWithNotesSchema.safeParse(JSON.parse(text));
    return parsed.success
      ? parsed.data.map((item) => ({
          word: item.word,
          meaning: item.meaning,
          ...(item.notes ? { notes: item.notes } : {}),
        }))
      : [];
  } catch {
    return [];
  }
}

export function serializeWordMeaningsWithNotes(
  input: WordMeaningWithNote[] | null | undefined,
): string {
  if (!input || input.length === 0) {
    return "[]";
  }

  return JSON.stringify(input);
}

export function cardHasPhraseAnalysis(
  card: Pick<CardRecord, "phoneticSpelling" | "wordMeaningsWithNotes">,
): boolean {
  return hasMeaningfulText(card.phoneticSpelling) && card.wordMeaningsWithNotes.length > 0;
}

export function cardHasBaseContent(
  card: Pick<
    CardRecord,
    "english" | "exampleFr" | "exampleEn" | "visualPrompt" | "wordAudioText"
  >,
): boolean {
  return (
    hasMeaningfulText(card.english) &&
    hasMeaningfulText(card.exampleFr) &&
    hasMeaningfulText(card.exampleEn) &&
    hasMeaningfulText(card.visualPrompt) &&
    hasMeaningfulText(card.wordAudioText)
  );
}

export function cardHasReadyContent(
  card: Pick<
    CardRecord,
    | "english"
    | "exampleFr"
    | "exampleEn"
    | "visualPrompt"
    | "wordAudioText"
    | "phoneticSpelling"
    | "wordMeaningsWithNotes"
  >,
): boolean {
  return cardHasBaseContent(card) && cardHasPhraseAnalysis(card);
}
