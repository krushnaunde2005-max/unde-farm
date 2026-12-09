import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-guard";
import {
  createMigrationFingerprint,
  normalizeMessageHash,
  normalizePhone,
  validateEnquiryPayload,
} from "@/lib/enquiry-utils";
import { validateProductPayload } from "@/lib/product-utils";
import {
  type DbProductRow,
  getSupabaseServerClient,
} from "@/lib/supabase-server";

const ALLOWED_STATUSES = ["new", "read", "replied"] as const;

function arraysEqual(a: string[] | null, b: string[]): boolean {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== b[i]) return false;
  }
  return true;
}

function toCanonicalIsoDate(raw: unknown, fallbackIndex: number): string {
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date(Date.UTC(2024, 0, 1, 0, 0, fallbackIndex)).toISOString();
}

export async function POST(request: Request) {
  const auth = await requireAdminSession();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = (await request.json()) as {
      products?: unknown[];
      enquiries?: unknown[];
    };

    const rawProducts = Array.isArray(body?.products) ? body.products : [];
    const rawEnquiries = Array.isArray(body?.enquiries) ? body.enquiries : [];

    const supabase = getSupabaseServerClient();

    let importedProducts = 0;
    let updatedProducts = 0;
    let skippedProducts = 0;

    if (rawProducts.length > 0) {
      const { data: existingRows, error: fetchProdErr } = await supabase
        .from("products")
        .select("*");

      if (fetchProdErr) {
        return NextResponse.json(
          { success: false, error: "Failed to read existing products." },
          { status: 500 }
        );
      }

      const existingByName = new Map<string, DbProductRow>();
      let maxSortOrder = 0;
      for (const row of (existingRows ?? []) as DbProductRow[]) {
        existingByName.set(row.name.trim().toLowerCase(), row);
        if (row.sort_order > maxSortOrder) {
          maxSortOrder = row.sort_order;
        }
      }

      for (const rawProduct of rawProducts) {
        const validation = validateProductPayload(rawProduct);
        if (!validation.ok) {
          skippedProducts++;
          continue;
        }

        const key = validation.data.name.trim().toLowerCase();
        const existing = existingByName.get(key);

        if (existing) {
          const changed =
            existing.description !== validation.data.description ||
            Number(existing.price) !== validation.data.price ||
            existing.unit !== validation.data.unit ||
            Number(existing.stock) !== validation.data.stock ||
            existing.stock_unit !== validation.data.stock_unit ||
            existing.image !== validation.data.image ||
            (existing.badge ?? null) !== validation.data.badge ||
            Boolean(existing.is_available) !== validation.data.is_available ||
            !arraysEqual(existing.features, validation.data.features);

          if (!changed) {
            skippedProducts++;
            continue;
          }

          const { data: updated, error: updateErr } = await supabase
            .from("products")
            .update(validation.data)
            .eq("id", existing.id)
            .select("*")
            .single();

          if (updateErr) {
            return NextResponse.json(
              {
                success: false,
                error: `Failed to update product "${validation.data.name}".`,
              },
              { status: 500 }
            );
          }

          existingByName.set(key, updated as DbProductRow);
          updatedProducts++;
        } else {
          maxSortOrder += 1;
          const { data: inserted, error: insertErr } = await supabase
            .from("products")
            .insert({
              ...validation.data,
              sort_order: maxSortOrder,
            })
            .select("*")
            .single();

          if (insertErr) {
            // Handle concurrent retry race on unique product name cleanly
            if (insertErr.code === "23505") {
              skippedProducts++;
              continue;
            }
            return NextResponse.json(
              {
                success: false,
                error: `Failed to insert product "${validation.data.name}".`,
              },
              { status: 500 }
            );
          }

          existingByName.set(key, inserted as DbProductRow);
          importedProducts++;
        }
      }
    }

    let importedEnquiries = 0;
    let skippedEnquiries = 0;

    if (rawEnquiries.length > 0) {
      const enquiryRowsToUpsert: Array<{
        name: string;
        phone: string;
        email: string | null;
        message: string;
        type: "general" | "wholesale" | "order";
        status: "new" | "read" | "replied";
        normalized_phone: string;
        message_hash: string;
        migration_fingerprint: string;
        created_at: string;
      }> = [];

      const seenFingerprints = new Set<string>();

      for (let i = 0; i < rawEnquiries.length; i++) {
        const rawEnquiry = rawEnquiries[i];
        const validation = validateEnquiryPayload(rawEnquiry);
        if (!validation.ok) {
          skippedEnquiries++;
          continue;
        }

        const rawObj = rawEnquiry as Record<string, unknown>;
        const statusRaw =
          typeof rawObj.status === "string" ? rawObj.status.trim() : "new";
        const status = ALLOWED_STATUSES.includes(
          statusRaw as (typeof ALLOWED_STATUSES)[number]
        )
          ? (statusRaw as "new" | "read" | "replied")
          : "new";

        const createdAtIso = toCanonicalIsoDate(rawObj.createdAt, i);
        const normPhone = normalizePhone(validation.data.phone);
        const msgHash = normalizeMessageHash(validation.data.message);
        const fingerprint = createMigrationFingerprint(
          validation.data.phone,
          createdAtIso,
          validation.data.message
        );

        if (seenFingerprints.has(fingerprint)) {
          skippedEnquiries++;
          continue;
        }
        seenFingerprints.add(fingerprint);

        enquiryRowsToUpsert.push({
          name: validation.data.name,
          phone: validation.data.phone,
          email: validation.data.email,
          message: validation.data.message,
          type: validation.data.type,
          status,
          normalized_phone: normPhone,
          message_hash: msgHash,
          migration_fingerprint: fingerprint,
          created_at: createdAtIso,
        });
      }

      if (enquiryRowsToUpsert.length > 0) {
        const { data: upsertedRows, error: upsertErr } = await supabase
          .from("enquiries")
          .upsert(enquiryRowsToUpsert, {
            onConflict: "migration_fingerprint",
            ignoreDuplicates: true,
          })
          .select("id");

        if (upsertErr) {
          return NextResponse.json(
            { success: false, error: "Failed to migrate enquiries." },
            { status: 500 }
          );
        }

        importedEnquiries = Array.isArray(upsertedRows)
          ? upsertedRows.length
          : 0;
        skippedEnquiries += Math.max(
          0,
          enquiryRowsToUpsert.length - importedEnquiries
        );
      }
    }

    return NextResponse.json({
      success: true,
      summary: {
        importedProducts,
        updatedProducts,
        skippedProducts,
        importedEnquiries,
        skippedEnquiries,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid migration payload." },
      { status: 400 }
    );
  }
}

