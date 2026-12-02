/**
 * POST /api/corpus/topics (brief 020 slice 2): label topic clusters from a
 * user's uploaded search, check for existing reviews outside it, and score each
 * as a review opportunity. Body: titles and counts only — the strict schema
 * rejects abstracts or any other field. Records never reach the server.
 */
import { NextResponse } from "next/server";
import { toApiError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { CorpusTopicsRequestSchema, OPPORTUNITY_FORMULA } from "@/lib/corpus-gap";
import { analyzeClusters } from "@/lib/corpus-gap-server";

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in to analyse an uploaded search." }, { status: 401 });
    }
    const parsed = CorpusTopicsRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request: send cluster summaries (terms, up to 8 titles, counts) only.", issues: parsed.error.issues.slice(0, 5) },
        { status: 400 }
      );
    }
    const { topics, geminiCalls } = await analyzeClusters(parsed.data.clusters);
    return NextResponse.json({ topics, geminiCalls, formula: OPPORTUNITY_FORMULA });
  } catch (err) {
    const apiErr = toApiError(err);
    return NextResponse.json({ error: apiErr.userMessage }, { status: apiErr.statusCode });
  }
}
