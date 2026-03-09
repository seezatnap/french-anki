import { z } from "zod";

const envSchema = z.object({
  TURSO_URL: z.string().min(1),
  TURSO_TOKEN: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1).optional(),
  ELEVENLABS_API_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  OPENAI_CARD_MODEL: z.string().min(1).default("gpt-5.4"),
  ELEVENLABS_TTS_MODEL: z.string().min(1).default("eleven_multilingual_v2"),
  ELEVENLABS_VOICE_ID: z.string().min(1).default("8qnuneLiGjGrT4A62CCe"),
  GEMINI_IMAGE_MODEL: z
    .string()
    .min(1)
    .default("gemini-3.1-flash-image-preview"),
  CARD_PREFETCH_AHEAD: z.coerce.number().int().min(1).max(20).default(6),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
}

export const env = parsed.data;
