import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

export type AdminGuardResult =
  | { authorized: true; username: string }
  | { authorized: false; response: NextResponse };

export async function requireAdminSession(): Promise<AdminGuardResult> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifySessionToken(token);

  if (!session.valid || !session.username) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: "Unauthorized. Please log in as admin." },
        { status: 401 }
      ),
    };
  }

  return { authorized: true, username: session.username };
}

