import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/auth";
import { appendMessage, validateMessageContent } from "@/lib/feedback";

export const preferredRegion = "hkg1";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const body = (await req.json().catch(() => null)) as { content?: unknown };

  const validation = validateMessageContent(body?.content);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.message, code: validation.code }, { status: 400 });
  }

  return appendMessage(req, id, body!.content as string);
}
