import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { hasInformalSecondPerson } from "@/lib/formal-second-person";
import type { CardRowLike } from "@/lib/internal-types";
import {
  cardHasBaseContent,
  cardHasPhraseAnalysis,
  cardHasReadyContent,
  parseWordMeaningsWithNotes,
  phraseAnalysisSchema,
  serializeWordMeaningsWithNotes,
} from "@/lib/phrase-analysis";
import type { CardRecord, WordMeaningWithNote } from "@/lib/types";

const generatedCardContentSchema = z.object({
  english: z.string().trim().min(1),
  exampleFr: z.string().trim().min(1),
  exampleEn: z.string().trim().min(1),
  visualPrompt: z.string().trim().min(1),
  wordAudioText: z.string().trim().min(1),
  phoneticSpelling: z.string().trim().min(1),
  wordMeaningsWithNotes: phraseAnalysisSchema.shape.wordMeaningsWithNotes,
  notes: z.string().trim().min(1).nullable(),
});

type GeneratedCardContent = z.infer<typeof generatedCardContentSchema>;
type GeneratedPhraseAnalysis = z.infer<typeof phraseAnalysisSchema>;
type EnsureCardContentOptions = {
  forceSection?: "analysis" | "all";
};

const contentJobs = new Map<string, Promise<CardRecord>>();
let openAiClient: OpenAI | null = null;

function getOpenAiClient() {
  if (!env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is required for card content generation.");
  }

  if (!openAiClient) {
    openAiClient = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  }

  return openAiClient;
}

function mapCard(row: CardRowLike): CardRecord {
  return {
    id: row.id,
    position: Number(row.position),
    french: row.french,
    english: row.english,
    exampleFr: row.example_fr,
    exampleEn: row.example_en,
    visualPrompt: row.visual_prompt,
    wordAudioText: row.word_audio_text,
    phoneticSpelling: row.phonetic_spelling,
    wordMeaningsWithNotes: parseWordMeaningsWithNotes(row.word_meanings_with_notes),
    notes: row.notes ?? undefined,
    source: row.source ?? null,
    frequencyCount: row.frequency_count === null ? null : Number(row.frequency_count),
    contentStatus:
      row.content_status === "pending" || row.content_status === "error"
        ? row.content_status
        : "ready",
    contentError: row.content_error ?? null,
    contentUpdatedAt: row.content_updated_at ?? null,
    isFavorite: Boolean(row.is_favorite),
    isActive: Boolean(row.is_active),
  };
}

async function getCardRow(cardId: string): Promise<CardRecord | null> {
  const result = await getDb().execute({
    sql: `
      SELECT
        id,
        position,
        french,
        english,
        example_fr,
        example_en,
        visual_prompt,
        word_audio_text,
        phonetic_spelling,
        word_meanings_with_notes,
        notes,
        source,
        frequency_count,
        content_status,
        content_error,
        content_updated_at,
        is_favorite,
        is_active
      FROM cards
      WHERE id = ?
      LIMIT 1
    `,
    args: [cardId],
  });

  if (!result.rows[0]) {
    return null;
  }

  return mapCard(result.rows[0] as unknown as CardRowLike);
}

function tokenizeFrenchSurface(input: string): string[] {
  return (
    input
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .replace(/[’']/g, "'")
      .match(/[\p{L}']+/gu) ?? []
  );
}

function assertNonOverlappingPhraseRows(
  phrase: string,
  rows: WordMeaningWithNote[],
  cardId: string,
) {
  const phraseTokens = tokenizeFrenchSurface(phrase);
  let cursor = 0;

  for (const row of rows) {
    const rowTokens = tokenizeFrenchSurface(row.word);

    if (rowTokens.length === 0) {
      throw new Error(`Empty phrase-analysis row returned for ${cardId}.`);
    }

    const nextPhraseSlice = phraseTokens.slice(cursor, cursor + rowTokens.length);

    if (nextPhraseSlice.join(" ") !== rowTokens.join(" ")) {
      throw new Error(
        `Phrase-analysis rows must cover the phrase once in order without overlap. Problem row "${row.word}" for ${cardId}.`,
      );
    }

    cursor += rowTokens.length;
  }

  if (cursor !== phraseTokens.length) {
    throw new Error(
      `Phrase-analysis rows did not cover the full phrase for ${cardId}.`,
    );
  }
}

async function generateCardContent(card: CardRecord): Promise<GeneratedCardContent> {
  const client = getOpenAiClient();
  const systemPrompt =
    "You create recognition-first French flashcard content for English speakers. Return strict JSON only. Keep translations concise. Use one short, natural, learner-friendly French sentence. For function words or pronouns, choose a clear common use in context. If the sentence addresses someone as 'you' or uses 'your', always use formal French second-person forms like vous, votre, vos, s'il vous plaît, or inverted -vous questions. Never use informal second-person forms such as tu, toi, te, t', ton, ta, tes, or singular informal imperatives. Do not preserve informal second-person wording from existing examples. visualPrompt must describe a concrete everyday scene in plain English for a Corporate Memphis illustration and must not include any visible text. wordAudioText must be the exact French TTS input for the standalone spoken word; if the normal spelling causes wrong isolated pronunciation, use a short French respelling instead of IPA. phoneticSpelling must be an English-friendly lowercase respelling of exampleFr, never IPA, with spaces between beats and optional parentheses for nasal sounds like uh(n). It must cover the full exampleFr from start to finish with no omitted words, contractions, or spoken particles. wordMeaningsWithNotes must follow the order of exampleFr and cover each French surface token exactly once. For fixed multi-word expressions like il y a, est-ce que, or s'il vous plaît, use one row for the full chunk and do not also add separate rows for the internal words. Do not include overlapping rows. Add short notes only when pronunciation, idiom, contraction, or grammar needs clarification. When notes are unnecessary, return null for notes fields instead of omitting them.";
  const requestPayload = {
    french: card.french,
    rank: card.position,
    existingEnglish: card.english,
    existingExampleFr: card.exampleFr,
    existingExampleEn: card.exampleEn,
    existingVisualPrompt: card.visualPrompt,
    existingWordAudioText: card.wordAudioText,
    existingNotes: card.notes ?? "",
    constraints: {
      english: "short gloss or short gloss pair",
      exampleFr: "simple French sentence, ideally under 12 words",
      exampleEn: "natural direct translation of exampleFr",
      visualPrompt:
        "single-sentence scene description matching exampleFr, no text overlays",
      wordAudioText:
        "short French TTS input for the standalone word only; use the original word if it already pronounces correctly, otherwise a French respelling like pa for pas",
      phoneticSpelling:
        "complete English-friendly phonetic respelling of the entire exampleFr, lowercase, not IPA, with every spoken word represented in order",
      wordMeaningsWithNotes:
        "ordered array of { word, meaning, notes } that covers exampleFr exactly once in order; use one combined row for fixed expressions like il y a and do not also include separate rows for their internal words; use null for notes when not needed",
      notes:
        "short learner note when needed, otherwise null",
    },
  };
  const correctionPrompt =
    "Your previous exampleFr used informal second-person French. Rewrite it with formal second-person only: use vous/votre/vos/s'il vous plaît or -vous inversion, and never use tu/toi/te/t'/ton/ta/tes.";
  let informalExampleError: Error | null = null;

  for (const needsCorrection of [false, true]) {
    const response = await client.chat.completions.parse({
      model: env.OPENAI_CARD_MODEL,
      temperature: 0.4,
      response_format: zodResponseFormat(generatedCardContentSchema, "card_content"),
      messages: [
        {
          role: "system",
          content: systemPrompt,
        },
        {
          role: "user",
          content: JSON.stringify(requestPayload),
        },
        ...(needsCorrection
          ? [
              {
                role: "user" as const,
                content: correctionPrompt,
              },
            ]
          : []),
      ],
    });

    const parsed = response.choices[0]?.message.parsed;

    if (!parsed || !cardHasReadyContent(parsed)) {
      throw new Error(`Incomplete card content returned for ${card.id}.`);
    }

    if (hasInformalSecondPerson(parsed.exampleFr)) {
      informalExampleError = new Error(
        `Generated informal second-person example for ${card.id}.`,
      );
      continue;
    }

    assertNonOverlappingPhraseRows(parsed.exampleFr, parsed.wordMeaningsWithNotes, card.id);
    return parsed;
  }

  throw informalExampleError ?? new Error(`Content generation failed for ${card.id}.`);
}

async function generatePhraseAnalysis(card: CardRecord): Promise<GeneratedPhraseAnalysis> {
  const client = getOpenAiClient();
  const response = await client.chat.completions.parse({
    model: env.OPENAI_CARD_MODEL,
    temperature: 0.2,
    response_format: zodResponseFormat(phraseAnalysisSchema, "phrase_analysis"),
    messages: [
      {
        role: "system",
        content:
          "You explain short French learner phrases for English speakers. Return strict JSON only. phoneticSpelling must be a lowercase, English-friendly respelling of the exact French phrase, never IPA. It must cover every spoken word from start to finish in order, with no omissions for contractions, function words, or repeated sounds. wordMeaningsWithNotes must be an ordered array of { word, meaning, notes } that covers the phrase exactly once in order with no overlapping rows. For fixed expressions like il y a, est-ce que, or s'il vous plaît, use a single combined row for the full chunk and do not also emit separate rows for the words inside that chunk. Prefer direct x -> y style glosses. Add short notes only when pronunciation, idiom, contraction, or a multi-word expression needs explanation, and otherwise return notes as null.",
      },
      {
        role: "user",
        content: JSON.stringify({
          frenchPhrase: card.exampleFr,
          cardWordOrPhrase: card.french,
          englishMeaning: card.english,
          exampleTranslation: card.exampleEn,
          guidance: {
            phoneticSpelling:
              "sound the full phrase out for an English speaker, like eel yah uh(n), with spaces and no IPA symbols, and do not skip any spoken words",
            wordMeaningsWithNotes:
              "cover the phrase exactly once in order, use one row for fixed chunks like il y a, and never include both a chunk row and its internal words",
          },
        }),
      },
    ],
  });

  const parsed = response.choices[0]?.message.parsed;

  if (!parsed || !cardHasPhraseAnalysis(parsed)) {
    throw new Error(`Incomplete phrase analysis returned for ${card.id}.`);
  }

  assertNonOverlappingPhraseRows(card.exampleFr, parsed.wordMeaningsWithNotes, card.id);

  return parsed;
}

export function cardNeedsContent(card: CardRecord): boolean {
  return hasInformalSecondPerson(card.exampleFr) || !cardHasReadyContent(card);
}

export async function ensureCardContent(
  card: CardRecord,
  options?: EnsureCardContentOptions,
): Promise<CardRecord> {
  const forceSection = options?.forceSection;

  if (!forceSection && !cardNeedsContent(card)) {
    if (card.contentStatus !== "ready") {
      const nowIso = new Date().toISOString();
      await getDb().execute({
        sql: `
          UPDATE cards
          SET content_status = 'ready', content_error = NULL, content_updated_at = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [nowIso, nowIso, card.id],
      });
      const refreshed = await getCardRow(card.id);
      if (refreshed) {
        return refreshed;
      }
    }

    return card;
  }

  const activeJob = contentJobs.get(card.id);
  if (activeJob) {
    return activeJob;
  }

  const job = (async () => {
    const nowIso = new Date().toISOString();
    const needsFormalRewrite = hasInformalSecondPerson(card.exampleFr);
    await getDb().execute({
      sql: `
        UPDATE cards
        SET content_status = 'pending', content_error = NULL, updated_at = ?
        WHERE id = ?
      `,
      args: [nowIso, card.id],
    });

    try {
      const contentUpdatedAt = new Date().toISOString();
      if (!needsFormalRewrite && forceSection !== "all" && cardHasBaseContent(card)) {
        const analysis = await generatePhraseAnalysis(card);
        await getDb().execute({
          sql: `
            UPDATE cards
            SET
              phonetic_spelling = ?,
              word_meanings_with_notes = ?,
              content_status = 'ready',
              content_error = NULL,
              content_updated_at = ?,
              updated_at = ?
            WHERE id = ?
          `,
          args: [
            analysis.phoneticSpelling.trim(),
            serializeWordMeaningsWithNotes(analysis.wordMeaningsWithNotes),
            contentUpdatedAt,
            contentUpdatedAt,
            card.id,
          ],
        });
      } else {
        const generated = await generateCardContent(card);
        await getDb().execute({
          sql: `
            UPDATE cards
            SET
              english = ?,
              example_fr = ?,
              example_en = ?,
              visual_prompt = ?,
              word_audio_text = ?,
              phonetic_spelling = ?,
              word_meanings_with_notes = ?,
              notes = ?,
              content_status = 'ready',
              content_error = NULL,
              content_updated_at = ?,
              updated_at = ?
            WHERE id = ?
          `,
          args: [
            generated.english.trim(),
            generated.exampleFr.trim(),
            generated.exampleEn.trim(),
            generated.visualPrompt.trim(),
            generated.wordAudioText.trim(),
            generated.phoneticSpelling.trim(),
            serializeWordMeaningsWithNotes(generated.wordMeaningsWithNotes),
            generated.notes?.trim() || card.notes || null,
            contentUpdatedAt,
            contentUpdatedAt,
            card.id,
          ],
        });
      }

      const refreshed = await getCardRow(card.id);

      if (!refreshed) {
        throw new Error(`Card ${card.id} disappeared after content generation.`);
      }

      return refreshed;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown generation error";
      const failedAt = new Date().toISOString();
      await getDb().execute({
        sql: `
          UPDATE cards
          SET content_status = 'error', content_error = ?, content_updated_at = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [message, failedAt, failedAt, card.id],
      });
      throw error;
    }
  })().finally(() => {
    contentJobs.delete(card.id);
  });

  contentJobs.set(card.id, job);
  return job;
}

export async function regenerateCardPhraseAnalysis(card: CardRecord): Promise<CardRecord> {
  return ensureCardContent(card, { forceSection: "analysis" });
}
