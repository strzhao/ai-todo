import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/auth";
import { submitFeedback, validateFeedbackInput } from "@/lib/feedback";

export const preferredRegion = "hkg1";

export async function POST(req: NextRequest) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    type?: unknown;
    description?: unknown;
    attachments?: unknown;
  };

  const validation = validateFeedbackInput({
    type: body?.type as never,
    description: body?.description as never,
    attachments: body?.attachments as never,
  });
  if (!validation.valid) {
    return NextResponse.json({ error: validation.message, code: validation.code }, { status: 400 });
  }

  return submitFeedback(req, {
    type: body!.type as never,
    description: body!.description as string,
    attachments: Array.isArray(body!.attachments) ? (body!.attachments as string[]) : undefined,
  });
}
