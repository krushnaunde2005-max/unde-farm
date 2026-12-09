import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-guard";
import { isValidUuid } from "@/lib/enquiry-utils";
import {
  type DbEnquiryRow,
  getSupabaseServerClient,
  mapEnquiryRow,
} from "@/lib/supabase-server";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const ALLOWED_STATUSES = ["new", "read", "replied"] as const;

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireAdminSession();
  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: "Invalid enquiry ID." }, { status: 400 });
  }

  try {
    const body = await request.json();
    const status = typeof body?.status === "string" ? body.status.trim() : "";

    if (!ALLOWED_STATUSES.includes(status as (typeof ALLOWED_STATUSES)[number])) {
      return NextResponse.json(
        { error: "Invalid enquiry status." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("enquiries")
      .update({ status })
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: "Failed to update enquiry status." },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: "Enquiry not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      enquiry: mapEnquiryRow(data as DbEnquiryRow),
    });
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}

