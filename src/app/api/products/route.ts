import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-guard";
import { validateProductPayload } from "@/lib/product-utils";
import {
  type DbProductRow,
  getSupabaseServerClient,
  mapProductRow,
} from "@/lib/supabase-server";

export async function GET(request: Request) {
  const includeUnavailable =
    new URL(request.url).searchParams.get("includeUnavailable") === "true";

  if (includeUnavailable) {
    const auth = await requireAdminSession();
    if (!auth.authorized) {
      return auth.response;
    }
  }

  try {
    const supabase = getSupabaseServerClient();
    let query = supabase
      .from("products")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (!includeUnavailable) {
      query = query.eq("is_available", true);
    }

    const { data, error } = await query;

    if (error) {
      return NextResponse.json(
        { error: "Failed to load products." },
        { status: 500 }
      );
    }

    const products = (data as DbProductRow[]).map(mapProductRow);
    return NextResponse.json({ products });
  } catch {
    return NextResponse.json(
      { error: "Unable to connect to product catalog." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireAdminSession();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await request.json();
    const validation = validateProductPayload(body);

    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const { data: maxSortRow } = await supabase
      .from("products")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextSortOrder =
      typeof maxSortRow?.sort_order === "number" ? maxSortRow.sort_order + 1 : 100;

    const { data, error } = await supabase
      .from("products")
      .insert({
        ...validation.data,
        sort_order: nextSortOrder,
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: "A product with this name already exists." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Failed to create product." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { product: mapProductRow(data as DbProductRow) },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}

