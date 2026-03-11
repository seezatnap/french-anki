export type ReviewRating = 0 | 1 | 2 | 3;
export type QueueStage = "favorite" | "new" | "review";
export type CardContentStatus = "pending" | "ready" | "error";

export type WordMeaningWithNote = {
  word: string;
  meaning: string;
  notes?: string | null;
};

export type SeedCard = {
  id: string;
  position: number;
  french: string;
  english: string;
  exampleFr: string;
  exampleEn: string;
  visualPrompt: string;
  wordAudioText?: string;
  phoneticSpelling?: string;
  wordMeaningsWithNotes?: WordMeaningWithNote[];
  notes?: string;
};

export type PreferenceRecord = {
  dailyNewLimit: number;
  soundEnabled: boolean;
  autoPlayAudio: boolean;
};

export type CardRecord = Omit<SeedCard, "phoneticSpelling" | "wordMeaningsWithNotes"> & {
  phoneticSpelling: string;
  wordMeaningsWithNotes: WordMeaningWithNote[];
  source: string | null;
  frequencyCount: number | null;
  contentStatus: CardContentStatus;
  contentError: string | null;
  contentUpdatedAt: string | null;
  isFavorite: boolean;
  isActive: boolean;
};

export type ReviewStateRecord = {
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: string | null;
  lastReviewedAt: string | null;
  lapses: number;
  createdAt: string;
  updatedAt: string;
};

export type CardSnapshot = CardRecord & {
  stage: QueueStage;
  reviewState: ReviewComputationInput;
  wordAudioUrl: string | null;
  sentenceAudioUrl: string | null;
  illustrationUrl: string | null;
  note: string | null;
  hasAllAssets: boolean;
};

export type StudySnapshot = {
  currentCard: CardSnapshot | null;
  favorites: CardSnapshot[];
  preferences: PreferenceRecord;
  prefetchAhead: number;
  stats: {
    dueNow: number;
    newAvailable: number;
    learned: number;
    mastered: number;
    reviewsToday: number;
    totalCards: number;
  };
};

export type ReviewComputationInput = {
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  lapses: number;
};

export type ReviewComputationResult = ReviewComputationInput & {
  dueAt: string;
};

export type UpsertCardInput = {
  id: string;
  position: number;
  french: string;
  english?: string | null;
  exampleFr?: string | null;
  exampleEn?: string | null;
  visualPrompt?: string | null;
  wordAudioText?: string | null;
  phoneticSpelling?: string | null;
  wordMeaningsWithNotes?: WordMeaningWithNote[] | null;
  notes?: string | null;
  source?: string | null;
  frequencyCount?: number | null;
  contentStatus?: CardContentStatus;
  contentError?: string | null;
  isFavorite?: boolean;
  isActive?: boolean;
};
