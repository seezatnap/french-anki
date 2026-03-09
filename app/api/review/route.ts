import { NextResponse } from "next/server";
import { z } from "zod";

import { reviewCard } from "@/lib/study";

export const runtime = "nodejs";

const payloadSchema = z.object({
  cardId: z.string().min(1),
  rating: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
});

export async function POST(request: Request) {
  try {
    const payload = payloadSchema.parse(await request.json());
    const snapshot = await reviewCard(payload.cardId, payload.rating);

    return NextResponse.json({ snapshot });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Review failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
