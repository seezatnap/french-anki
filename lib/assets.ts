import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { GoogleGenAI } from "@google/genai";

import { ensureCardContent } from "@/lib/content";
import { env } from "@/lib/env";
import type { CardRecord } from "@/lib/types";

const sentenceRoot = path.join(
  process.cwd(),
  "public",
  "media",
  "tts",
  "sentences",
);
const illustrationRoot = path.join(
  process.cwd(),
  "public",
  "media",
  "illustrations",
);

let geminiClient: GoogleGenAI | null = null;
let elevenLabsClient: ElevenLabsClient | null = null;
const assetJobs = new Map<string, Promise<Awaited<ReturnType<typeof getAssetManifest>>>>();
const SENTENCE_AUDIO_VERSION = "v3";
const TTS_AUDIO_EXTENSION = "mp3";
const ELEVENLABS_OUTPUT_FORMAT = "mp3_44100_128";

function getSentenceAudioFileName(cardId: string) {
  return `${cardId}.${SENTENCE_AUDIO_VERSION}.${TTS_AUDIO_EXTENSION}`;
}

export function getAssetUrls(cardId: string) {
  return {
    sentenceAudioUrl: `/media/tts/sentences/${getSentenceAudioFileName(cardId)}`,
    illustrationUrl: `/media/illustrations/${cardId}.png`,
  };
}

async function getVersionedPublicUrl(
  diskPath: string,
  publicUrl: string,
): Promise<string | null> {
  try {
    const fileStat = await stat(diskPath);
    return `${publicUrl}?v=${Math.floor(fileStat.mtimeMs)}`;
  } catch {
    return null;
  }
}

export async function getAssetManifest(cardId: string) {
  const urls = getAssetUrls(cardId);
  const sentenceAudioPath = path.join(process.cwd(), "public", urls.sentenceAudioUrl);
  const illustrationPath = path.join(process.cwd(), "public", urls.illustrationUrl);

  const [sentenceAudioUrl, illustrationUrl] = await Promise.all([
    getVersionedPublicUrl(sentenceAudioPath, urls.sentenceAudioUrl),
    getVersionedPublicUrl(illustrationPath, urls.illustrationUrl),
  ]);

  return {
    wordAudioUrl: sentenceAudioUrl,
    sentenceAudioUrl,
    illustrationUrl,
  };
}

async function ensureDirectories() {
  await Promise.all([
    mkdir(sentenceRoot, { recursive: true }),
    mkdir(illustrationRoot, { recursive: true }),
  ]);
}

function getElevenLabsClient() {
  if (!env.ELEVENLABS_API_KEY) {
    throw new Error("ELEVENLABS_API_KEY is required for text-to-speech generation.");
  }

  if (!elevenLabsClient) {
    elevenLabsClient = new ElevenLabsClient({ apiKey: env.ELEVENLABS_API_KEY });
  }

  return elevenLabsClient;
}

function getGeminiClient() {
  if (!env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is required for illustration generation.");
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }

  return geminiClient;
}

async function synthesizeSpeech(
  text: string,
  destination: string,
) {
  const client = getElevenLabsClient();
  const narratedText = `[carefully] ${text} [short pause]`;

  try {
    const audio = await client.textToSpeech.convert(env.ELEVENLABS_VOICE_ID, {
      text: narratedText,
      modelId: env.ELEVENLABS_TTS_MODEL,
      outputFormat: ELEVENLABS_OUTPUT_FORMAT,
      languageCode: "fr",
      voiceSettings: {
        speed: 0.7,
        stability: 1,
        similarityBoost: 0.7,
      },
    });

    const buffer = Buffer.from(await new Response(audio).arrayBuffer());
    await writeFile(destination, buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown ElevenLabs error.";
    throw new Error(`ElevenLabs speech request failed: ${message}`);
  }
}

async function shouldRegenerateAsset(
  filePath: string,
  contentUpdatedAt: string | null,
  force?: boolean,
) {
  if (force) {
    return true;
  }

  try {
    const fileStat = await stat(filePath);

    if (!contentUpdatedAt) {
      return false;
    }

    return fileStat.mtimeMs < new Date(contentUpdatedAt).getTime();
  } catch {
    return true;
  }
}

async function generateIllustration(card: CardRecord, destination: string) {
  const client = getGeminiClient();
  const prompt = [
    "Create a Corporate Memphis illustration with a high-energy neon palette.",
    "Use flat vector geometry, joyful elongated characters, bold abstract shapes, and dynamic motion.",
    "Reflect the spoken phrase through a concrete everyday scene.",
    `French word or phrase: ${card.french}.`,
    `Meaning: ${card.english}.`,
    `Sentence: ${card.exampleFr}.`,
    `Scene direction: ${card.visualPrompt}.`,
    "No text, letters, speech bubbles, watermarks, UI chrome, or captions.",
    "Landscape 16:9 composition, friendly for a flashcard hero image, crisp edges, strong contrast.",
    "Keep the primary action centered so it reads clearly inside a contained 16:9 frame.",
  ].join(" ");

  const response = await client.models.generateContent({
    model: env.GEMINI_IMAGE_MODEL,
    contents: prompt,
  });

  const imagePart = response.candidates?.[0]?.content?.parts?.find(
    (part) => typeof part.inlineData?.data === "string",
  );

  if (!imagePart?.inlineData?.data) {
    throw new Error("Gemini did not return an inline image payload.");
  }

  await writeFile(destination, Buffer.from(imagePart.inlineData.data, "base64"));
}

async function prepareAssetContext(card: CardRecord) {
  const preparedCard = await ensureCardContent(card);
  await ensureDirectories();

  return {
    preparedCard,
    sentenceAudioDestination: path.join(
      sentenceRoot,
      getSentenceAudioFileName(preparedCard.id),
    ),
    illustrationDestination: path.join(illustrationRoot, `${preparedCard.id}.png`),
  };
}

async function runAssetJob(
  cardId: string,
  task: () => Promise<Awaited<ReturnType<typeof getAssetManifest>>>,
) {
  const activeJob = assetJobs.get(cardId);
  if (activeJob) {
    return activeJob;
  }

  const job = task().finally(() => {
    assetJobs.delete(cardId);
  });

  assetJobs.set(cardId, job);
  return job;
}

export async function regenerateCardAudio(
  card: CardRecord,
  options?: { force?: boolean },
) {
  return runAssetJob(card.id, async () => {
    const { preparedCard, sentenceAudioDestination } = await prepareAssetContext(card);
    if (
      await shouldRegenerateAsset(
        sentenceAudioDestination,
        preparedCard.contentUpdatedAt,
        options?.force,
      )
    ) {
      await synthesizeSpeech(preparedCard.exampleFr, sentenceAudioDestination);
    }

    return getAssetManifest(preparedCard.id);
  });
}

export async function regenerateCardImage(
  card: CardRecord,
  options?: { force?: boolean },
) {
  return runAssetJob(card.id, async () => {
    const { preparedCard, illustrationDestination } = await prepareAssetContext(card);

    if (
      await shouldRegenerateAsset(
        illustrationDestination,
        preparedCard.contentUpdatedAt,
        options?.force,
      )
    ) {
      await generateIllustration(preparedCard, illustrationDestination);
    }

    return getAssetManifest(preparedCard.id);
  });
}

export async function generateAssetsForCard(
  card: CardRecord,
  options?: { force?: boolean },
) {
  return runAssetJob(card.id, async () => {
    const { preparedCard, sentenceAudioDestination, illustrationDestination } =
      await prepareAssetContext(card);

    if (
      await shouldRegenerateAsset(
        sentenceAudioDestination,
        preparedCard.contentUpdatedAt,
        options?.force,
      )
    ) {
      await synthesizeSpeech(preparedCard.exampleFr, sentenceAudioDestination);
    }

    if (
      await shouldRegenerateAsset(
        illustrationDestination,
        preparedCard.contentUpdatedAt,
        options?.force,
      )
    ) {
      await generateIllustration(preparedCard, illustrationDestination);
    }

    return getAssetManifest(preparedCard.id);
  });
}
