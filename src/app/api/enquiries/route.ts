import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-guard";
import { validateEnquiryPayload } from "@/lib/enquiry-utils";
import {
  type DbEnquiryRow,
  getSupabaseServerClient,
  mapEnquiryRow,
} from "@/lib/supabase-server";

// Best-effort per-instance IP burst throttle (5 enquiries per 10 minutes)
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const ipHits = new Map<string, number[]>();

function isIpRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (ipHits.get(ip) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX) {
    ipHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return false;
}

function getClientIp(request: Request): string {
  const netlifyIp = request.headers.get("x-nf-client-connection-ip");
  if (netlifyIp) return netlifyIp.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "unknown";
}

interface AtomicEnquiryRpcRow {
  is_duplicate: boolean;
  id: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  message: string | null;
  type: "general" | "wholesale" | "order" | null;
  status: "new" | "read" | "replied" | null;
  created_at: string | null;
}

export async function GET() {
  const auth = await requireAdminSession();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("enquiries")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json(
        { error: "Failed to load enquiries." },
        { status: 500 }
      );
    }

    const enquiries = (data as DbEnquiryRow[]).map(mapEnquiryRow);
    return NextResponse.json({ enquiries });
  } catch {
    return NextResponse.json(
      { error: "Unable to connect to enquiries database." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.json();

    if (rawBody && typeof rawBody === "object") {
      const bodyObj = rawBody as Record<string, unknown>;

      // Honeypot check: bots filling hidden field are rejected without writing to DB
      if (typeof bodyObj.website === "string" && bodyObj.website.trim().length > 0) {
        return NextResponse.json(
          { error: "Invalid submission." },
          { status: 400 }
        );
      }

      // Minimum interactive fill time check (1.2 seconds)
      if (
        typeof bodyObj.startedAt === "number" &&
        Number.isFinite(bodyObj.startedAt) &&
        Date.now() - bodyObj.startedAt < 1200
      ) {
        return NextResponse.json(
          { error: "Please take a moment to review your enquiry before sending." },
          { status: 429 }
        );
      }
    }

    const validation = validateEnquiryPayload(rawBody);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const clientIp = getClientIp(request);
    if (clientIp !== "unknown" && isIpRateLimited(clientIp)) {
      return NextResponse.json(
        { error: "Too many enquiries sent. Please wait a few minutes and try again." },
        { status: 429 }
      );
    }

    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase.rpc("submit_enquiry_atomic", {
      p_name: validation.data.name,
      p_phone: validation.data.phone,
      p_email: validation.data.email ?? "",
      p_message: validation.data.message,
      p_type: validation.data.type,
    });

    if (error) {
      return NextResponse.json(
        { error: "Failed to submit enquiry. Please try again." },
        { status: 500 }
      );
    }

    const rows = Array.isArray(data) ? (data as AtomicEnquiryRpcRow[]) : [];
    const result = rows[0];

    if (!result) {
      return NextResponse.json(
        { error: "Unexpected response while saving enquiry." },
        { status: 500 }
      );
    }

    if (result.is_duplicate) {
      return NextResponse.json(
        {
          error:
            "This enquiry was already received recently. Please wait a few minutes before resending.",
        },
        { status: 429 }
      );
    }

    return NextResponse.json(
      {
        enquiry: {
          id: result.id,
          name: result.name,
          phone: result.phone,
          email: result.email ?? undefined,
          message: result.message,
          type: result.type,
          status: result.status,
          createdAt: result.created_at,
        },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}

