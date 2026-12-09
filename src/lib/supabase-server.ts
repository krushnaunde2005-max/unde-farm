import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Enquiry, Product } from "@/lib/types";

export interface DbProductRow {
  id: string;
  name: string;
  description: string;
  price: number | string;
  unit: string;
  stock: number;
  stock_unit: string;
  image: string;
  badge: string | null;
  is_available: boolean;
  features: string[] | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface DbEnquiryRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  message: string;
  type: "general" | "wholesale" | "order";
  status: "new" | "read" | "replied";
  normalized_phone: string | null;
  message_hash: string | null;
  migration_fingerprint: string | null;
  created_at: string;
}

export function getSupabaseServerClient(): SupabaseClient {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable."
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function mapProductRow(row: DbProductRow): Product {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    unit: row.unit,
    stock: Number(row.stock),
    stockUnit: row.stock_unit,
    image: row.image,
    badge: row.badge ?? undefined,
    isAvailable: Boolean(row.is_available),
    features: Array.isArray(row.features) ? row.features : [],
  };
}

export function mapEnquiryRow(row: DbEnquiryRow): Enquiry {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email ?? undefined,
    message: row.message,
    type: row.type,
    createdAt: row.created_at,
    status: row.status,
  };
}

