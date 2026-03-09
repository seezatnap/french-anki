import { NextResponse } from "next/server";
import { z } from "zod";

import { env } from "@/lib/env";
import { prefetchUpcomingCards } from "@/lib/prefetch";

export const runtime = "nodejs";

const payloadSchema = z.object({
  aheadCount: z.number().int().min(1).max(20).optional(),
  excludeCardId: z.string().min(1).optional(),
});

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const payload = payloadSchema.parse(rawBody ? JSON.parse(rawBody) : {});
    const result = await prefetchUpcomingCards({
      aheadCount: payload.aheadCount ?? env.CARD_PREFETCH_AHEAD,
      excludeCardId: payload.excludeCardId,
    });

    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Prefetch failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
