import { NextResponse } from "next/server";
import { z } from "zod";

import { toggleFavorite } from "@/lib/study";

export const runtime = "nodejs";

const payloadSchema = z.object({
  cardId: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const payload = payloadSchema.parse(await request.json());
    const snapshot = await toggleFavorite(payload.cardId);

    return NextResponse.json({ snapshot });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Favorite update failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
