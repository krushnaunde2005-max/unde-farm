import { createHash } from "node:crypto";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ASCII_WHITESPACE_REGEX = /[ \t\n\r\f\v]+/g;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Canonical phone normalization matching public.normalize_phone(text) in PostgreSQL.
 */
export function normalizePhone(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/[^0-9]+/g, "");
  return digits.length > 0 ? digits : trimmed.toLowerCase();
}

/**
 * Canonical message hash matching public.normalize_message_hash(text) in PostgreSQL.
 * Uses the explicit shared ASCII whitespace set: space, tab, LF, CR, FF, VT.
 */
export function normalizeMessageHash(message: string): string {
  const normalized = message
    .replace(ASCII_WHITESPACE_REGEX, " ")
    .replace(/^ +| +$/g, "")
    .toLowerCase();
  return createHash("md5").update(normalized, "utf8").digest("hex");
}

/**
 * Deterministic fingerprint for retry-safe localStorage enquiry migration.
 */
export function createMigrationFingerprint(
  phone: string,
  createdAtIso: string,
  message: string
): string {
  const normPhone = normalizePhone(phone);
  const msgHash = normalizeMessageHash(message);
  return createHash("md5")
    .update(`${normPhone}|${createdAtIso}|${msgHash}`, "utf8")
    .digest("hex");
}

export interface ValidatedEnquiryInput {
  name: string;
  phone: string;
  email: string | null;
  message: string;
  type: "general" | "wholesale" | "order";
}

export function validateEnquiryPayload(
  raw: unknown
): { ok: true; data: ValidatedEnquiryInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid request payload." };
  }

  const body = raw as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const emailRaw = typeof body.email === "string" ? body.email.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const typeRaw = typeof body.type === "string" ? body.type.trim() : "general";

  if (name.length < 2 || name.length > 120) {
    return {
      ok: false,
      error: "Please enter a valid name (2 to 120 characters).",
    };
  }

  const digitsCount = phone.replace(/[^0-9]+/g, "").length;
  if (phone.length < 7 || phone.length > 30 || digitsCount < 7 || digitsCount > 15) {
    return {
      ok: false,
      error: "Please enter a valid phone number.",
    };
  }

  if (emailRaw.length > 0) {
    if (emailRaw.length > 254 || !EMAIL_REGEX.test(emailRaw)) {
      return { ok: false, error: "Please enter a valid email address." };
    }
  }

  if (message.length < 5 || message.length > 2000) {
    return {
      ok: false,
      error: "Please enter a message between 5 and 2000 characters.",
    };
  }

  const allowedTypes = ["general", "wholesale", "order"] as const;
  if (!allowedTypes.includes(typeRaw as (typeof allowedTypes)[number])) {
    return { ok: false, error: "Invalid enquiry type." };
  }

  return {
    ok: true,
    data: {
      name,
      phone,
      email: emailRaw.length > 0 ? emailRaw : null,
      message,
      type: typeRaw as "general" | "wholesale" | "order",
    },
  };
}

