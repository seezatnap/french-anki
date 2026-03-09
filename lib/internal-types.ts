export type CardRowLike = {
  id: string;
  position: number;
  french: string;
  english: string;
  example_fr: string;
  example_en: string;
  visual_prompt: string;
  word_audio_text: string;
  phonetic_spelling: string;
  word_meanings_with_notes: string;
  notes: string | null;
  source: string | null;
  frequency_count: number | null;
  content_status: string;
  content_error: string | null;
  content_updated_at: string | null;
  is_active: number;
};
