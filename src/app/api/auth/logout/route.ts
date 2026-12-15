import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/server/auth";

export const runtime = "nodejs";

export async function POST() {
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: "/panel" },
  });
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
