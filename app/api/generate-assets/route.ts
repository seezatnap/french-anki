import { NextResponse } from "next/server";
import { z } from "zod";

import { generateAssetsForCard, regenerateCardAudio, regenerateCardImage } from "@/lib/assets";
import { regenerateCardPhraseAnalysis } from "@/lib/content";
import { getCardById, getStudySnapshot } from "@/lib/study";

export const runtime = "nodejs";

const payloadSchema = z.object({
  cardId: z.string().min(1),
  force: z.boolean().optional(),
  section: z.enum(["audio", "image", "analysis"]).optional(),
});

export async function POST(request: Request) {
  try {
    const payload = payloadSchema.parse(await request.json());
    const card = await getCardById(payload.cardId);

    if (!card) {
      return NextResponse.json({ error: "Card not found." }, { status: 404 });
    }

    if (payload.section === "audio") {
      await regenerateCardAudio(card, { force: payload.force ?? true });
    } else if (payload.section === "image") {
      await regenerateCardImage(card, { force: payload.force ?? true });
    } else if (payload.section === "analysis") {
      await regenerateCardPhraseAnalysis(card);
    } else {
      await generateAssetsForCard(card, { force: payload.force });
    }

    const snapshot = await getStudySnapshot();

    return NextResponse.json({ snapshot });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Asset generation failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
