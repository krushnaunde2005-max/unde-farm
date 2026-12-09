import { NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  createSessionToken,
  verifyAdminCredentials,
} from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const username = typeof body?.username === "string" ? body.username.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";

    const { configured, valid } = await verifyAdminCredentials(username, password);

    if (!configured) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin authentication is not configured on the server.",
        },
        { status: 500 }
      );
    }

    if (!valid) {
      return NextResponse.json(
        { success: false, error: "Invalid username or password." },
        { status: 401 }
      );
    }

    const token = await createSessionToken(username);
    if (!token) {
      return NextResponse.json(
        { success: false, error: "Unable to create admin session." },
        { status: 500 }
      );
    }

    const response = NextResponse.json({ success: true });
    response.cookies.set(ADMIN_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: ADMIN_SESSION_TTL_SECONDS,
    });
    return response;
  } catch {
    return NextResponse.json(
      { success: false, error: "Authentication failed. Please try again." },
      { status: 400 }
    );
  }
}
