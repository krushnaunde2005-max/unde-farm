export interface ValidatedProductInput {
  name: string;
  description: string;
  price: number;
  unit: string;
  stock: number;
  stock_unit: string;
  image: string;
  badge: string | null;
  is_available: boolean;
  features: string[];
}

export function validateProductPayload(
  raw: unknown
): { ok: true; data: ValidatedProductInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid product payload." };
  }

  const body = raw as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const price = Number(body.price);
  const unit =
    typeof body.unit === "string" && body.unit.trim().length > 0
      ? body.unit.trim()
      : "per kg";
  const stock = Number(body.stock);
  const stockUnit =
    typeof body.stockUnit === "string" && body.stockUnit.trim().length > 0
      ? body.stockUnit.trim()
      : "kg";
  const imageRaw =
    typeof body.image === "string" && body.image.trim().length > 0
      ? body.image.trim()
      : "/sitafal_product.png";
  const badgeRaw = typeof body.badge === "string" ? body.badge.trim() : "";
  const isAvailable =
    typeof body.isAvailable === "boolean" ? body.isAvailable : true;
  const features = Array.isArray(body.features)
    ? body.features
        .filter((f): f is string => typeof f === "string")
        .map((f) => f.trim())
        .filter(Boolean)
    : [];

  if (name.length < 1 || name.length > 120) {
    return {
      ok: false,
      error: "Product name is required (1 to 120 characters).",
    };
  }

  if (description.length < 1 || description.length > 1000) {
    return {
      ok: false,
      error: "Product description is required (1 to 1000 characters).",
    };
  }

  if (!Number.isFinite(price) || price < 0) {
    return { ok: false, error: "Product price must be 0 or greater." };
  }

  if (!Number.isFinite(stock) || !Number.isInteger(stock) || stock < 0) {
    return {
      ok: false,
      error: "Product stock must be a whole number (0 or greater).",
    };
  }

  if (unit.length > 40 || stockUnit.length > 40) {
    return {
      ok: false,
      error: "Unit fields must be 40 characters or fewer.",
    };
  }

  if (
    !imageRaw.startsWith("/") &&
    !imageRaw.startsWith("https://") &&
    !imageRaw.startsWith("http://")
  ) {
    return { ok: false, error: "Invalid product image URL." };
  }

  return {
    ok: true,
    data: {
      name,
      description,
      price: Math.round(price * 100) / 100,
      unit,
      stock,
      stock_unit: stockUnit,
      image: imageRaw,
      badge: badgeRaw.length > 0 ? badgeRaw : null,
      is_available: isAvailable,
      features,
    },
  };
}

