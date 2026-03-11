import { createClient, type Client } from "@libsql/client";

import { env } from "@/lib/env";
import { hasInformalSecondPerson } from "@/lib/formal-second-person";
import { cardHasReadyContent, serializeWordMeaningsWithNotes } from "@/lib/phrase-analysis";
import { defaultSeedCards } from "@/lib/seed";
import type { CardContentStatus, SeedCard } from "@/lib/types";

const DEFAULT_PROFILE_ID = "solo-profile";

let client: Client | null = null;
let schemaPromise: Promise<void> | null = null;

export function getDefaultProfileId(): string {
  return DEFAULT_PROFILE_ID;
}

export function getDb(): Client {
  if (!client) {
    client = createClient({
      url: env.TURSO_URL,
      authToken: env.TURSO_TOKEN,
    });
  }

  return client;
}

export async function ensureDatabase(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = ensureDatabaseInternal();
  }

  return schemaPromise;
}

async function ensureColumn(sql: string) {
  try {
    await getDb().execute(sql);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!message.includes("duplicate column name")) {
      throw error;
    }
  }
}

function inferContentStatus(card: SeedCard): CardContentStatus {
  return cardHasReadyContent({
    english: card.english,
    exampleFr: card.exampleFr,
    exampleEn: card.exampleEn,
    visualPrompt: card.visualPrompt,
    wordAudioText: card.wordAudioText ?? "",
    phoneticSpelling: card.phoneticSpelling ?? "",
    wordMeaningsWithNotes: card.wordMeaningsWithNotes ?? [],
  })
    && !hasInformalSecondPerson(card.exampleFr)
    ? "ready"
    : "pending";
}

async function ensureDatabaseInternal(): Promise<void> {
  const db = getDb();

  await db.execute(`
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      french TEXT NOT NULL,
      english TEXT NOT NULL DEFAULT '',
      example_fr TEXT NOT NULL DEFAULT '',
      example_en TEXT NOT NULL DEFAULT '',
      visual_prompt TEXT NOT NULL DEFAULT '',
      word_audio_text TEXT NOT NULL DEFAULT '',
      phonetic_spelling TEXT NOT NULL DEFAULT '',
      word_meanings_with_notes TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      source TEXT,
      frequency_count INTEGER,
      content_status TEXT NOT NULL DEFAULT 'ready',
      content_error TEXT,
      content_updated_at TEXT,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS review_state (
      profile_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      repetitions INTEGER NOT NULL DEFAULT 0,
      interval_days INTEGER NOT NULL DEFAULT 0,
      ease_factor REAL NOT NULL DEFAULT 2.5,
      due_at TEXT,
      last_reviewed_at TEXT,
      lapses INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (profile_id, card_id),
      FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS review_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      rating INTEGER NOT NULL,
      previous_interval_days INTEGER NOT NULL,
      next_interval_days INTEGER NOT NULL,
      reviewed_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS preferences (
      profile_id TEXT PRIMARY KEY,
      daily_new_limit INTEGER NOT NULL DEFAULT 15,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      auto_play_audio INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_review_due ON review_state(profile_id, due_at)`,
  );
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_review_log_day ON review_log(profile_id, reviewed_at)`,
  );
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_cards_position ON cards(position)`);

  await ensureColumn(`ALTER TABLE cards ADD COLUMN source TEXT`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN frequency_count INTEGER`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN content_status TEXT NOT NULL DEFAULT 'ready'`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN content_error TEXT`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN content_updated_at TEXT`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN word_audio_text TEXT NOT NULL DEFAULT ''`);
  await ensureColumn(`ALTER TABLE cards ADD COLUMN phonetic_spelling TEXT NOT NULL DEFAULT ''`);
  await ensureColumn(
    `ALTER TABLE cards ADD COLUMN word_meanings_with_notes TEXT NOT NULL DEFAULT '[]'`,
  );
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_cards_active_position ON cards(is_active, position)`);

  const now = new Date().toISOString();

  await db.execute({
    sql: `
      INSERT OR IGNORE INTO preferences (
        profile_id, daily_new_limit, sound_enabled, auto_play_audio, created_at, updated_at
      ) VALUES (?, 15, 1, 1, ?, ?)
    `,
    args: [DEFAULT_PROFILE_ID, now, now],
  });

  for (const card of defaultSeedCards) {
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO cards (
          id, position, french, english, example_fr, example_en, visual_prompt, word_audio_text, phonetic_spelling, word_meanings_with_notes, notes, source, frequency_count, content_status, content_error, content_updated_at, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        card.id,
        card.position,
        card.french,
        card.english,
        card.exampleFr,
        card.exampleEn,
        card.visualPrompt,
        card.wordAudioText ?? "",
        card.phoneticSpelling ?? "",
        serializeWordMeaningsWithNotes(card.wordMeaningsWithNotes),
        card.notes ?? null,
        "seed",
        null,
        inferContentStatus(card),
        null,
        now,
        1,
        now,
        now,
      ],
    });
  }
}
