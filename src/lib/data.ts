import { Product, Enquiry, GalleryImage } from "./types";

// ============================================================
// DEFAULT PRODUCT DATA
// ============================================================
export const DEFAULT_PRODUCTS: Product[] = [
  {
    id: "large-size",
    name: "Large Size Sitafal",
    description:
      "Handpicked, large-sized custard apples selected for their size, sweetness and ripeness. Ideal for gifting.",
    price: 200,
    unit: "per kg",
    stock: 50,
    stockUnit: "kg",
    image: "/sitafal_hero.png",
    badge: "Large Size",
    isAvailable: true,
    features: ["Handpicked Selection", "Large Size", "Gift Ready"],
  },
  {
    id: "medium-size",
    name: "Medium Size Sitafal",
    description:
      "Carefully selected Sitafal with consistent quality. Each fruit is checked for ripeness and sweetness before packing.",
    price: 100,
    unit: "per kg",
    stock: 75,
    stockUnit: "kg",
    image: "/sitafal_product.png",
    badge: "Medium Size",
    isAvailable: true,
    features: ["Quality Checked", "Consistent Sweetness", "Family Pack"],
  },
  {
    id: "small-size",
    name: "Small Size Sitafal",
    description:
      "Freshly harvested, sweet and aromatic custard apples. Perfect for daily consumption.",
    price: 120,
    unit: "per kg",
    stock: 100,
    stockUnit: "kg",
    image: "/sitafal_product.png",
    badge: "Small Size",
    isAvailable: true,
    features: ["Freshly Harvested", "Natural Farming", "Sweet & Aromatic"],
  },
];

// ============================================================
// localStorage Data Layer
// ============================================================
const PRODUCTS_KEY = "undeFarm_products";
const ENQUIRIES_KEY = "undeFarm_enquiries";

export const getProducts = (): Product[] => {
  if (typeof window === "undefined") return DEFAULT_PRODUCTS;
  try {
    const stored = localStorage.getItem(PRODUCTS_KEY);
    return stored ? JSON.parse(stored) : DEFAULT_PRODUCTS;
  } catch {
    return DEFAULT_PRODUCTS;
  }
};

export const saveProducts = (products: Product[]): void => {
  if (typeof window === "undefined") return;
  localStorage.setItem(PRODUCTS_KEY, JSON.stringify(products));
};

export const getEnquiries = (): Enquiry[] => {
  if (typeof window === "undefined") return [];
  try {
    const stored = localStorage.getItem(ENQUIRIES_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
};

export const saveEnquiry = (enquiry: Omit<Enquiry, "id" | "createdAt" | "status">): void => {
  if (typeof window === "undefined") return;
  const enquiries = getEnquiries();
  const newEnquiry: Enquiry = {
    ...enquiry,
    id: Date.now().toString(),
    createdAt: new Date().toISOString(),
    status: "new",
  };
  localStorage.setItem(ENQUIRIES_KEY, JSON.stringify([newEnquiry, ...enquiries]));
};

export const updateEnquiryStatus = (id: string, status: Enquiry["status"]): void => {
  if (typeof window === "undefined") return;
  const enquiries = getEnquiries();
  const updated = enquiries.map((e) => (e.id === id ? { ...e, status } : e));
  localStorage.setItem(ENQUIRIES_KEY, JSON.stringify(updated));
};

// ============================================================
// GALLERY DATA
// ============================================================
export const GALLERY_IMAGES: GalleryImage[] = [
  { id: "g1", src: "/sitafal_hero.png", alt: "Fresh Sitafal fruits", category: "fruits", caption: "Fresh Sitafal from Unde Farm" },
  { id: "g2", src: "/sitafal_product.png", alt: "Premium Sitafal", category: "fruits", caption: "Premium quality custard apples" },
  { id: "g3", src: "/farm_landscape.png", alt: "Unde Farm orchard", category: "farm", caption: "Our Sitafal orchard in Karjule Harya" },
  { id: "g4", src: "/sitafal_tree.png", alt: "Sitafal growing on tree", category: "fruits", caption: "Fruits growing on our farm trees" },
  { id: "g5", src: "/harvest_scene.png", alt: "Harvest time at Unde Farm", category: "harvest", caption: "Careful harvest for best quality" },
  { id: "g6", src: "/sitafal_packaging.png", alt: "Sitafal packaging", category: "packaging", caption: "Ready for delivery" },
  { id: "g7", src: "/farm_landscape.png", alt: "Farm view", category: "farm", caption: "Beautiful farm landscape" },
  { id: "g8", src: "/sitafal_tree.png", alt: "Sitafal trees", category: "farm", caption: "Healthy custard apple trees" },
];
