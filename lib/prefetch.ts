import { generateAssetsForCard } from "@/lib/assets";
import { ensureCardContent } from "@/lib/content";
import type { CardRecord } from "@/lib/types";
import { env } from "@/lib/env";
import { getUpcomingEncounterCards } from "@/lib/study";

export type UpcomingCardPreloadStep = {
  name: string;
  run: (card: CardRecord) => Promise<CardRecord | void>;
};

export const defaultUpcomingCardPreloadSteps: UpcomingCardPreloadStep[] = [
  {
    name: "content",
    run: ensureCardContent,
  },
  {
    name: "assets",
    run: async (card) => {
      await generateAssetsForCard(card);
    },
  },
];

export async function prefetchUpcomingCards(options?: {
  aheadCount?: number;
  excludeCardId?: string;
  steps?: UpcomingCardPreloadStep[];
}) {
  const aheadCount = options?.aheadCount ?? env.CARD_PREFETCH_AHEAD;
  const queue = await getUpcomingEncounterCards(aheadCount, {
    excludeCardId: options?.excludeCardId,
  });
  const steps = options?.steps ?? defaultUpcomingCardPreloadSteps;

  const processed: string[] = [];

  for (const encounter of queue) {
    let currentCard = encounter.card;

    for (const step of steps) {
      const nextCard = await step.run(currentCard);
      if (nextCard) {
        currentCard = nextCard;
      }
    }

    processed.push(currentCard.id);
  }

  return {
    aheadCount,
    processed,
  };
}
