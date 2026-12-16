import BarcodeProduct from "../models/BarcodeProduct.js";
import { estimateShelfLifeDays, expiryDateFromToday } from "./shelfLifeEstimator.js";

const OPEN_FOOD_FACTS_URL = "https://world.openfoodfacts.org/api/v2/product";

export const isValidBarcode = (barcode) => /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(barcode);

export const normalizeOpenFoodFactsProduct = (data) => {
  if (data?.status !== 1 || !data.product) return null;

  const product = data.product;
  const name = [product.product_name_en, product.product_name, product.generic_name_en, product.generic_name]
    .find((value) => typeof value === "string" && value.trim());
  if (!name) return null;

  const categories = Array.isArray(product.categories_tags)
    ? product.categories_tags.map((tag) => tag.replace(/^[a-z]{2,3}:/i, "").replaceAll("-", " "))
    : [];

  return {
    name: name.trim(),
    category: categories.join(", "),
    imageUrl: typeof product.image_front_small_url === "string" ? product.image_front_small_url : "",
  };
};

export const findOpenFoodFactsProduct = async (barcode, fetchImpl = fetch) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetchImpl(
      `${OPEN_FOOD_FACTS_URL}/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_en,generic_name,generic_name_en,categories_tags,image_front_small_url`,
      {
        headers: { "User-Agent": "RecipePlanner/1.0 (food barcode lookup)" },
        signal: controller.signal,
      }
    );
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new Error(`Open Food Facts returned ${response.status}`);
    return normalizeOpenFoodFactsProduct(await response.json());
  } finally {
    clearTimeout(timeout);
  }
};

export const findUPCItemDBProduct = async (barcode, fetchImpl = fetch) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetchImpl(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`,
      { signal: controller.signal }
    );
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new Error(`UPCitemdb returned ${response.status}`);

    const data = await response.json();
    const product = data.items?.[0];
    if (!product?.title) return null;

    return {
      name: product.title.trim(),
      category: typeof product.category === "string" ? product.category.replace(/>/g, ", ").trim() : "",
      imageUrl: Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : "",
    };
  } finally {
    clearTimeout(timeout);
  }
};

export const buildBarcodeLookupResult = (barcode, product, today) => {
  if (!product) return { found: false, barcode };

  const shelfLifeDays = estimateShelfLifeDays(product.category, product.name);
  return {
    found: true,
    barcode,
    name: product.name,
    quantity: 1,
    unit: "",
    expiryDate: expiryDateFromToday(shelfLifeDays, today),
    expiryDateEstimated: true,
    category: product.category || "pantry",
    ...(product.imageUrl ? { imageUrl: product.imageUrl } : {}),
  };
};

export const findSavedBarcodeProduct = (userId, barcode) =>
  BarcodeProduct.findOne({ user: userId, barcode });

export const saveBarcodeProduct = async (userId, item) => {
  if (!item.barcode || !item.name) return;

  try {
    await BarcodeProduct.findOneAndUpdate(
      { user: userId, barcode: item.barcode },
      {
        $set: {
          name: item.name,
          category: item.category || "",
          imageUrl: item.imageUrl || "",
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    console.error("BARCODE CATALOG ERROR:", error);
  }
};