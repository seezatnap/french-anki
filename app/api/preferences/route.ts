import { NextResponse } from "next/server";
import { z } from "zod";

import { updatePreferences } from "@/lib/study";

export const runtime = "nodejs";

const payloadSchema = z.object({
  dailyNewLimit: z.number().int().min(5).max(30).optional(),
  soundEnabled: z.boolean().optional(),
  autoPlayAudio: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const payload = payloadSchema.parse(await request.json());
    const snapshot = await updatePreferences(payload);

    return NextResponse.json({ snapshot });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Preference update failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
