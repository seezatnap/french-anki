import type { InStatement } from "@libsql/client";

import { getAssetManifest } from "@/lib/assets";
import { ensureCardContent } from "@/lib/content";
import { ensureDatabase, getDb, getDefaultProfileId } from "@/lib/db";
import { env } from "@/lib/env";
import { hasInformalSecondPerson } from "@/lib/formal-second-person";
import type { CardRowLike } from "@/lib/internal-types";
import {
  cardHasReadyContent,
  parseWordMeaningsWithNotes,
  serializeWordMeaningsWithNotes,
} from "@/lib/phrase-analysis";
import { computeNextReview } from "@/lib/srs";
import type {
  CardContentStatus,
  CardRecord,
  CardSnapshot,
  PreferenceRecord,
  QueueStage,
  ReviewRating,
  ReviewStateRecord,
  StudySnapshot,
  UpsertCardInput,
  WordMeaningWithNote,
} from "@/lib/types";
import { hasMeaningfulText, startOfUtcDay } from "@/lib/utils";

type ReviewRow = {
  repetitions: number;
  interval_days: number;
  ease_factor: number;
  due_at: string | null;
  last_reviewed_at: string | null;
  lapses: number;
  created_at: string;
  updated_at: string;
};

type PreferenceRow = {
  daily_new_limit: number;
  sound_enabled: number;
  auto_play_audio: number;
};

type EncounterCard = {
  card: CardRecord;
  stage: QueueStage;
};

function asObject<T>(row: unknown): T {
  return row as T;
}

function normalizeStatus(status: string): CardContentStatus {
  if (status === "pending" || status === "error") {
    return status;
  }

  return "ready";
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
    contentStatus: normalizeStatus(row.content_status),
    contentError: row.content_error ?? null,
    contentUpdatedAt: row.content_updated_at ?? null,
    isFavorite: Boolean(row.is_favorite),
    isActive: Boolean(row.is_active),
  };
}

function mapReviewState(row: ReviewRow): ReviewStateRecord {
  return {
    repetitions: Number(row.repetitions),
    intervalDays: Number(row.interval_days),
    easeFactor: Number(row.ease_factor),
    dueAt: row.due_at,
    lastReviewedAt: row.last_reviewed_at,
    lapses: Number(row.lapses),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPreferences(row: PreferenceRow | undefined): PreferenceRecord {
  if (!row) {
    return {
      dailyNewLimit: 15,
      soundEnabled: true,
      autoPlayAudio: true,
    };
  }

  return {
    dailyNewLimit: Number(row.daily_new_limit),
    soundEnabled: Boolean(row.sound_enabled),
    autoPlayAudio: Boolean(row.auto_play_audio),
  };
}

async function getPreferences(profileId: string): Promise<PreferenceRecord> {
  const db = getDb();
  const result = await db.execute({
    sql: `
      SELECT daily_new_limit, sound_enabled, auto_play_audio
      FROM preferences
      WHERE profile_id = ?
      LIMIT 1
    `,
    args: [profileId],
  });

  return mapPreferences(result.rows[0] ? asObject<PreferenceRow>(result.rows[0]) : undefined);
}

async function getCounts(profileId: string, nowIso: string, todayIso: string) {
  const db = getDb();
  const statements: InStatement[] = [
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM review_state rs
        INNER JOIN cards c ON c.id = rs.card_id
        WHERE rs.profile_id = ?
          AND c.is_active = 1
          AND rs.due_at IS NOT NULL
          AND rs.due_at <= ?
      `,
      args: [profileId, nowIso],
    },
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM review_state rs
        INNER JOIN cards c ON c.id = rs.card_id
        WHERE rs.profile_id = ?
          AND c.is_active = 1
          AND rs.created_at >= ?
      `,
      args: [profileId, todayIso],
    },
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM review_state rs
        INNER JOIN cards c ON c.id = rs.card_id
        WHERE rs.profile_id = ?
          AND c.is_active = 1
          AND rs.repetitions > 0
      `,
      args: [profileId],
    },
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM review_state rs
        INNER JOIN cards c ON c.id = rs.card_id
        WHERE rs.profile_id = ?
          AND c.is_active = 1
          AND rs.interval_days >= 21
      `,
      args: [profileId],
    },
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM review_log rl
        INNER JOIN cards c ON c.id = rl.card_id
        WHERE rl.profile_id = ?
          AND c.is_active = 1
          AND rl.reviewed_at >= ?
      `,
      args: [profileId, todayIso],
    },
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM cards
        WHERE is_active = 1
      `,
      args: [],
    },
    {
      sql: `
        SELECT COUNT(*) AS count
        FROM cards c
        WHERE c.is_active = 1
          AND NOT EXISTS (
            SELECT 1
            FROM review_state rs
            WHERE rs.profile_id = ?
              AND rs.card_id = c.id
          )
      `,
      args: [profileId],
    },
  ];

  const [dueRows, introducedRows, learnedRows, masteredRows, reviewsRows, totalRows, unseenRows] =
    await db.batch(statements, "read");

  return {
    dueNow: Number(asObject<{ count: number }>(dueRows.rows[0]).count),
    introducedToday: Number(asObject<{ count: number }>(introducedRows.rows[0]).count),
    learned: Number(asObject<{ count: number }>(learnedRows.rows[0]).count),
    mastered: Number(asObject<{ count: number }>(masteredRows.rows[0]).count),
    reviewsToday: Number(asObject<{ count: number }>(reviewsRows.rows[0]).count),
    totalCards: Number(asObject<{ count: number }>(totalRows.rows[0]).count),
    unseen: Number(asObject<{ count: number }>(unseenRows.rows[0]).count),
  };
}

async function getReviewCards(
  profileId: string,
  nowIso: string,
  limit: number,
  excludeCardId?: string,
): Promise<CardRecord[]> {
  if (limit <= 0) {
    return [];
  }

  const args: Array<string | number> = [profileId, nowIso];
  let exclusionSql = "";

  if (excludeCardId) {
    exclusionSql = "AND c.id != ?";
    args.push(excludeCardId);
  }

  args.push(limit);

  const result = await getDb().execute({
    sql: `
      SELECT
        c.id,
        c.position,
        c.french,
        c.english,
        c.example_fr,
        c.example_en,
        c.visual_prompt,
        c.word_audio_text,
        c.phonetic_spelling,
        c.word_meanings_with_notes,
        c.notes,
        c.source,
        c.frequency_count,
        c.content_status,
        c.content_error,
        c.content_updated_at,
        c.is_favorite,
        c.is_active
      FROM cards c
      INNER JOIN review_state rs
        ON rs.card_id = c.id
      WHERE rs.profile_id = ?
        AND c.is_active = 1
        AND rs.due_at IS NOT NULL
        AND rs.due_at <= ?
        ${exclusionSql}
      ORDER BY rs.due_at ASC, c.position ASC
      LIMIT ?
    `,
    args,
  });

  return result.rows.map((row) => mapCard(asObject<CardRowLike>(row)));
}

async function getNewCards(
  profileId: string,
  limit: number,
  excludeCardId?: string,
): Promise<CardRecord[]> {
  if (limit <= 0) {
    return [];
  }

  const args: Array<string | number> = [];
  let exclusionSql = "";

  if (excludeCardId) {
    exclusionSql = "AND c.id != ?";
    args.push(excludeCardId);
  }

  args.push(profileId);
  args.push(limit);

  const result = await getDb().execute({
    sql: `
      SELECT
        c.id,
        c.position,
        c.french,
        c.english,
        c.example_fr,
        c.example_en,
        c.visual_prompt,
        c.word_audio_text,
        c.phonetic_spelling,
        c.word_meanings_with_notes,
        c.notes,
        c.source,
        c.frequency_count,
        c.content_status,
        c.content_error,
        c.content_updated_at,
        c.is_favorite,
        c.is_active
      FROM cards c
      WHERE c.is_active = 1
        ${exclusionSql}
        AND NOT EXISTS (
          SELECT 1
          FROM review_state rs
          WHERE rs.profile_id = ?
            AND rs.card_id = c.id
        )
      ORDER BY c.position ASC
      LIMIT ?
    `,
    args,
  });

  return result.rows.map((row) => mapCard(asObject<CardRowLike>(row)));
}

async function toCardSnapshot(card: CardRecord, stage: QueueStage): Promise<CardSnapshot> {
  const defaultReviewState = {
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    lapses: 0,
  };
  const profileId = getDefaultProfileId();
  const reviewResult = await getDb().execute({
    sql: `
      SELECT repetitions, interval_days, ease_factor, due_at, last_reviewed_at, lapses, created_at, updated_at
      FROM review_state
      WHERE profile_id = ?
        AND card_id = ?
      LIMIT 1
    `,
    args: [profileId, card.id],
  });
  const reviewState = reviewResult.rows[0]
    ? mapReviewState(asObject<ReviewRow>(reviewResult.rows[0]))
    : {
        ...defaultReviewState,
        dueAt: null,
        lastReviewedAt: null,
        createdAt: "",
        updatedAt: "",
      };
  const assets = await getAssetManifest(card.id);
  const hasAllAssets = Boolean(assets.sentenceAudioUrl && assets.illustrationUrl);

  return {
    ...card,
    stage,
    reviewState: {
      repetitions: reviewState.repetitions,
      intervalDays: reviewState.intervalDays,
      easeFactor: reviewState.easeFactor,
      lapses: reviewState.lapses,
    },
    wordAudioUrl: assets.wordAudioUrl,
    sentenceAudioUrl: assets.sentenceAudioUrl,
    illustrationUrl: assets.illustrationUrl,
    note: card.notes ?? null,
    hasAllAssets,
  };
}

async function getFavoriteCards(): Promise<CardRecord[]> {
  const result = await getDb().execute(`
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
    WHERE is_active = 1
      AND is_favorite = 1
    ORDER BY position ASC
  `);

  return result.rows.map((row) => mapCard(asObject<CardRowLike>(row)));
}

function mergeString(existing: string | undefined, incoming: string | null | undefined) {
  return hasMeaningfulText(incoming) ? incoming!.trim() : (existing ?? "");
}

function mergeWordMeaningsWithNotes(
  existing: WordMeaningWithNote[] | undefined,
  incoming: WordMeaningWithNote[] | null | undefined,
) {
  return incoming && incoming.length > 0 ? incoming : (existing ?? []);
}

function inferContentStatus(input: {
  english: string;
  exampleFr: string;
  exampleEn: string;
  visualPrompt: string;
  wordAudioText: string;
  phoneticSpelling: string;
  wordMeaningsWithNotes: WordMeaningWithNote[];
  requestedStatus?: CardContentStatus;
}): CardContentStatus {
  if (input.requestedStatus) {
    return input.requestedStatus;
  }

  return cardHasReadyContent(input) && !hasInformalSecondPerson(input.exampleFr)
    ? "ready"
    : "pending";
}

export async function getStudySnapshot(): Promise<StudySnapshot> {
  await ensureDatabase();

  const profileId = getDefaultProfileId();
  const now = new Date();
  const nowIso = now.toISOString();
  const todayIso = startOfUtcDay(now).toISOString();
  const preferences = await getPreferences(profileId);
  const counts = await getCounts(profileId, nowIso, todayIso);
  const newAvailable = Math.max(
    0,
    Math.min(counts.unseen, preferences.dailyNewLimit - counts.introducedToday),
  );

  const [reviewCard] = await getReviewCards(profileId, nowIso, 1);
  let currentEncounter: EncounterCard | null = reviewCard
    ? { card: reviewCard, stage: "review" }
    : null;

  if (!currentEncounter && newAvailable > 0) {
    const [newCard] = await getNewCards(profileId, 1);
    currentEncounter = newCard ? { card: newCard, stage: "new" as const } : null;
  }

  const currentCard = currentEncounter
    ? await toCardSnapshot(await ensureCardContent(currentEncounter.card), currentEncounter.stage)
    : null;
  const favoriteCards = await getFavoriteCards();
  const favorites = await Promise.all(
    favoriteCards.map(async (card) =>
      toCardSnapshot(await ensureCardContent(card), "favorite"),
    ),
  );

  return {
    currentCard,
    favorites,
    preferences,
    prefetchAhead: env.CARD_PREFETCH_AHEAD,
    stats: {
      dueNow: counts.dueNow,
      newAvailable,
      learned: counts.learned,
      mastered: counts.mastered,
      reviewsToday: counts.reviewsToday,
      totalCards: counts.totalCards,
    },
  };
}

export async function getCardById(cardId: string): Promise<CardRecord | null> {
  await ensureDatabase();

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

  return mapCard(asObject<CardRowLike>(result.rows[0]));
}

export async function getAllCards(options?: { activeOnly?: boolean }): Promise<CardRecord[]> {
  await ensureDatabase();

  const activeOnly = options?.activeOnly ?? true;
  const result = await getDb().execute(
    activeOnly
      ? `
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
          WHERE is_active = 1
          ORDER BY position ASC
        `
      : `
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
          ORDER BY is_active DESC, position ASC
        `,
  );

  return result.rows.map((row) => mapCard(asObject<CardRowLike>(row)));
}

export async function getUpcomingEncounterCards(
  limit: number,
  options?: { excludeCardId?: string },
): Promise<EncounterCard[]> {
  await ensureDatabase();

  const profileId = getDefaultProfileId();
  const now = new Date();
  const nowIso = now.toISOString();
  const todayIso = startOfUtcDay(now).toISOString();
  const preferences = await getPreferences(profileId);
  const counts = await getCounts(profileId, nowIso, todayIso);
  const newAvailable = Math.max(
    0,
    Math.min(counts.unseen, preferences.dailyNewLimit - counts.introducedToday),
  );

  const reviewCards = await getReviewCards(
    profileId,
    nowIso,
    limit,
    options?.excludeCardId,
  );
  const encounters: EncounterCard[] = reviewCards.map((card) => ({
    card,
    stage: "review",
  }));

  const remaining = limit - encounters.length;

  if (remaining > 0 && newAvailable > 0) {
    const newCards = await getNewCards(
      profileId,
      Math.min(remaining, newAvailable),
      options?.excludeCardId,
    );

    encounters.push(
      ...newCards.map((card) => ({
        card,
        stage: "new" as const,
      })),
    );
  }

  return encounters;
}

export async function reviewCard(cardId: string, rating: ReviewRating): Promise<StudySnapshot> {
  await ensureDatabase();

  const profileId = getDefaultProfileId();
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  const existing = await db.execute({
    sql: `
      SELECT repetitions, interval_days, ease_factor, due_at, last_reviewed_at, lapses, created_at, updated_at
      FROM review_state
      WHERE profile_id = ?
        AND card_id = ?
      LIMIT 1
    `,
    args: [profileId, cardId],
  });

  const previousState = existing.rows[0]
    ? mapReviewState(asObject<ReviewRow>(existing.rows[0]))
    : {
        repetitions: 0,
        intervalDays: 0,
        easeFactor: 2.5,
        dueAt: null,
        lastReviewedAt: null,
        lapses: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

  const next = computeNextReview(
    {
      repetitions: previousState.repetitions,
      intervalDays: previousState.intervalDays,
      easeFactor: previousState.easeFactor,
      lapses: previousState.lapses,
    },
    rating,
    now,
  );

  await db.execute({
    sql: `
      INSERT INTO review_state (
        profile_id, card_id, repetitions, interval_days, ease_factor, due_at, last_reviewed_at, lapses, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(profile_id, card_id) DO UPDATE SET
        repetitions = excluded.repetitions,
        interval_days = excluded.interval_days,
        ease_factor = excluded.ease_factor,
        due_at = excluded.due_at,
        last_reviewed_at = excluded.last_reviewed_at,
        lapses = excluded.lapses,
        updated_at = excluded.updated_at
    `,
    args: [
      profileId,
      cardId,
      next.repetitions,
      next.intervalDays,
      next.easeFactor,
      next.dueAt,
      nowIso,
      next.lapses,
      previousState.createdAt,
      nowIso,
    ],
  });

  await db.execute({
    sql: `
      INSERT INTO review_log (
        profile_id, card_id, rating, previous_interval_days, next_interval_days, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `,
    args: [
      profileId,
      cardId,
      rating,
      previousState.intervalDays,
      next.intervalDays,
      nowIso,
    ],
  });

  return getStudySnapshot();
}

export async function updatePreferences(input: Partial<PreferenceRecord>) {
  await ensureDatabase();

  const profileId = getDefaultProfileId();
  const current = await getPreferences(profileId);
  const merged = {
    dailyNewLimit: input.dailyNewLimit ?? current.dailyNewLimit,
    soundEnabled: input.soundEnabled ?? current.soundEnabled,
    autoPlayAudio: input.autoPlayAudio ?? current.autoPlayAudio,
  };

  const nowIso = new Date().toISOString();
  const db = getDb();

  await db.execute({
    sql: `
      UPDATE preferences
      SET daily_new_limit = ?, sound_enabled = ?, auto_play_audio = ?, updated_at = ?
      WHERE profile_id = ?
    `,
    args: [
      merged.dailyNewLimit,
      merged.soundEnabled ? 1 : 0,
      merged.autoPlayAudio ? 1 : 0,
      nowIso,
      profileId,
    ],
  });

  return getStudySnapshot();
}

export async function toggleFavorite(cardId: string): Promise<StudySnapshot> {
  await ensureDatabase();

  const card = await getCardById(cardId);

  if (!card) {
    throw new Error("Card not found.");
  }

  const nowIso = new Date().toISOString();
  await getDb().execute({
    sql: `
      UPDATE cards
      SET is_favorite = ?, updated_at = ?
      WHERE id = ?
    `,
    args: [card.isFavorite ? 0 : 1, nowIso, cardId],
  });

  return getStudySnapshot();
}

export async function upsertCards(
  cards: UpsertCardInput[],
  options?: { deactivateMissing?: boolean },
) {
  await ensureDatabase();

  const db = getDb();
  const nowIso = new Date().toISOString();

  if (options?.deactivateMissing) {
    await db.execute({
      sql: `UPDATE cards SET is_active = 0, updated_at = ?`,
      args: [nowIso],
    });
  }

  for (const input of cards) {
    const existing = await getCardById(input.id);
    const english = mergeString(existing?.english, input.english);
    const exampleFr = mergeString(existing?.exampleFr, input.exampleFr);
    const exampleEn = mergeString(existing?.exampleEn, input.exampleEn);
    const visualPrompt = mergeString(existing?.visualPrompt, input.visualPrompt);
    const wordAudioText = mergeString(existing?.wordAudioText, input.wordAudioText);
    const phoneticSpelling = mergeString(existing?.phoneticSpelling, input.phoneticSpelling);
    const wordMeaningsWithNotes = mergeWordMeaningsWithNotes(
      existing?.wordMeaningsWithNotes,
      input.wordMeaningsWithNotes,
    );
    const notes = hasMeaningfulText(input.notes)
      ? input.notes!.trim()
      : (existing?.notes ?? null);
    const source = input.source ?? existing?.source ?? null;
    const frequencyCount = input.frequencyCount ?? existing?.frequencyCount ?? null;
    const contentStatus = inferContentStatus({
      english,
      exampleFr,
      exampleEn,
      visualPrompt,
      wordAudioText,
      phoneticSpelling,
      wordMeaningsWithNotes,
      requestedStatus: input.contentStatus,
    });
    const contentError =
      contentStatus === "error" ? input.contentError ?? existing?.contentError ?? null : null;
    const contentUpdatedAt =
      contentStatus === "ready"
        ? nowIso
        : (existing?.contentUpdatedAt ?? (contentStatus === "pending" ? null : nowIso));
    const isFavorite = input.isFavorite ?? existing?.isFavorite ?? false;
    const isActive = input.isActive ?? true;
    const createdAt = existing ? existing.contentUpdatedAt ?? nowIso : nowIso;

    await db.execute({
      sql: `
        INSERT INTO cards (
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
          is_active,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          position = excluded.position,
          french = excluded.french,
          english = excluded.english,
          example_fr = excluded.example_fr,
          example_en = excluded.example_en,
          visual_prompt = excluded.visual_prompt,
          word_audio_text = excluded.word_audio_text,
          phonetic_spelling = excluded.phonetic_spelling,
          word_meanings_with_notes = excluded.word_meanings_with_notes,
          notes = excluded.notes,
          source = excluded.source,
          frequency_count = excluded.frequency_count,
          content_status = excluded.content_status,
          content_error = excluded.content_error,
          content_updated_at = excluded.content_updated_at,
          is_favorite = excluded.is_favorite,
          is_active = excluded.is_active,
          updated_at = excluded.updated_at
      `,
      args: [
        input.id,
        input.position,
        input.french.trim(),
        english,
        exampleFr,
        exampleEn,
        visualPrompt,
        wordAudioText,
        phoneticSpelling,
        serializeWordMeaningsWithNotes(wordMeaningsWithNotes),
        notes,
        source,
        frequencyCount,
        contentStatus,
        contentError,
        contentUpdatedAt,
        isFavorite ? 1 : 0,
        isActive ? 1 : 0,
        existing ? createdAt : nowIso,
        nowIso,
      ],
    });
  }
}
