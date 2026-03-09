import type {
  ReviewComputationInput,
  ReviewComputationResult,
  ReviewRating,
} from "@/lib/types";
import { clamp } from "@/lib/utils";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function computeNextReview(
  state: ReviewComputationInput,
  rating: ReviewRating,
  now = new Date(),
): ReviewComputationResult {
  const isLearning = state.intervalDays === 0;
  let repetitions = state.repetitions;
  let intervalDays = state.intervalDays;
  let easeFactor = state.easeFactor || 2.5;
  let lapses = state.lapses;
  let dueAt = new Date(now.getTime() + 10 * MINUTE);

  if (rating === 0) {
    repetitions = 0;
    intervalDays = 0;
    easeFactor = clamp(easeFactor - 0.2, 1.3, 2.8);
    lapses += 1;
    dueAt = new Date(now.getTime() + (isLearning ? MINUTE : 10 * MINUTE));
  } else if (isLearning && rating === 1) {
    repetitions = Math.max(repetitions, 0);
    intervalDays = 0;
    easeFactor = clamp(easeFactor - 0.05, 1.3, 2.8);
    dueAt = new Date(now.getTime() + 6 * MINUTE);
  } else if (isLearning && rating === 2) {
    if (repetitions === 0) {
      repetitions = 1;
      intervalDays = 0;
      dueAt = new Date(now.getTime() + 10 * MINUTE);
    } else {
      repetitions += 1;
      intervalDays = 1;
      dueAt = new Date(now.getTime() + DAY);
    }
  } else if (isLearning) {
    repetitions = Math.max(repetitions + 1, 2);
    intervalDays = 3;
    easeFactor = clamp(easeFactor + 0.12, 1.3, 3.0);
    dueAt = new Date(now.getTime() + 3 * DAY);
  } else if (rating === 1) {
    repetitions += 1;
    intervalDays = Math.max(1, Math.round(Math.max(intervalDays, 1) * 1.2));
    easeFactor = clamp(easeFactor - 0.05, 1.3, 2.8);
    dueAt = new Date(now.getTime() + Math.max(12 * HOUR, intervalDays * DAY));
  } else if (rating === 2) {
    repetitions += 1;
    intervalDays =
      repetitions <= 1
        ? 1
        : repetitions === 2
          ? 3
          : Math.max(3, Math.round(intervalDays * easeFactor));
    dueAt = new Date(now.getTime() + intervalDays * DAY);
  } else {
    repetitions += 1;
    easeFactor = clamp(easeFactor + 0.12, 1.3, 3.0);
    intervalDays =
      repetitions <= 1
        ? 3
        : repetitions === 2
          ? 6
          : Math.max(6, Math.round(intervalDays * (easeFactor + 0.2)));
    dueAt = new Date(now.getTime() + intervalDays * DAY);
  }

  return {
    repetitions,
    intervalDays,
    easeFactor,
    lapses,
    dueAt: dueAt.toISOString(),
  };
}
