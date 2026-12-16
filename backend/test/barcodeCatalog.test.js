import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBarcodeLookupResult,
  isValidBarcode,
  normalizeOpenFoodFactsProduct,
  findUPCItemDBProduct,
  findOpenFoodFactsProduct,
} from "../services/barcodeCatalog.js";

test("accepts supported UPC and EAN barcode lengths only", () => {
  for (const barcode of ["96385074", "614141000036", "4006381333931", "10012345000017"]) {
    assert.equal(isValidBarcode(barcode), true);
  }
  for (const barcode of ["1234567", "123456789", "123456789012345", "abcdefgh1234"]) {
    assert.equal(isValidBarcode(barcode), false);
  }
  assert.equal(isValidBarcode("4792090200210"), true);
});

test("unknown barcodes return a local catalog miss", () => {
  assert.deepEqual(buildBarcodeLookupResult("123456789012", null), {
    found: false,
    barcode: "123456789012",
  });
});

test("Open Food Facts products are normalized for pantry lookup", () => {
  assert.deepEqual(
    normalizeOpenFoodFactsProduct({
      status: 1,
      product: {
        product_name: "Example Oat Drink",
        product_name_en: "Oat Drink",
        categories_tags: ["en:plant-based-foods", "en:beverages"],
        image_front_small_url: "https://images.example.test/oat-drink.jpg",
      },
    }),
    {
      name: "Oat Drink",
      category: "plant based foods, beverages",
      imageUrl: "https://images.example.test/oat-drink.jpg",
    }
  );
  assert.equal(normalizeOpenFoodFactsProduct({ status: 0, product: {} }), null);
  assert.equal(normalizeOpenFoodFactsProduct({ status: 1, product: {} }), null);
});

test("barcode lookup results retain a recognized product image", () => {
  const result = buildBarcodeLookupResult(
    "123456789012",
    { name: "oat drink", category: "beverages", imageUrl: "https://images.example.test/oat.jpg" },
    "2026-12-16"
  );
  assert.equal(result.found, true);
  assert.equal(result.imageUrl, "https://images.example.test/oat.jpg");
});

test("saved products return details and a category-based expiry estimate", () => {
  const now = new Date();
  const today = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(
    now.getUTCDate()
  ).padStart(2, "0")}`;
  const expectedExpiry = new Date(`${today}T00:00:00.000Z`);
  expectedExpiry.setUTCDate(expectedExpiry.getUTCDate() + 365);
  const result = buildBarcodeLookupResult(
    "123456789012",
    { name: "canned tomatoes", category: "canned food" },
    today
  );

  assert.deepEqual(result, {
    found: true,
    barcode: "123456789012",
    name: "canned tomatoes",
    quantity: 1,
    unit: "",
    expiryDate: expectedExpiry.toISOString().slice(0, 10),
    expiryDateEstimated: true,
    category: "canned food",
  });
});

test("UPCitemdb products are normalized for pantry lookup", async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      items: [{
        title: "Example Oat Drink",
        category: "Plant-Based Foods>Beverages",
        images: ["https://images.example.test/oat-drink.jpg"],
      }],
    }),
  });

  assert.deepEqual(await findUPCItemDBProduct("123456789012", mockFetch), {
    name: "Example Oat Drink",
    category: "Plant-Based Foods, Beverages",
    imageUrl: "https://images.example.test/oat-drink.jpg",
  });

  const emptyFetch = async () => ({ ok: true, json: async () => ({ items: [] }) });
  assert.equal(await findUPCItemDBProduct("123456789012", emptyFetch), null);
});

test("Open Food Facts product lookup regression coverage", async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      status: 1,
      product: {
        product_name: "Example Oat Drink",
        product_name_en: "Oat Drink",
        categories_tags: ["en:plant-based-foods", "en:beverages"],
        image_front_small_url: "https://images.example.test/oat-drink.jpg",
      },
    }),
  });

  assert.deepEqual(await findOpenFoodFactsProduct("123456789012", mockFetch), {
    name: "Oat Drink",
    category: "plant based foods, beverages",
    imageUrl: "https://images.example.test/oat-drink.jpg",
  });

  const notFoundFetch = async () => ({ ok: true, status: 200, json: async () => ({ status: 0 }) });
  assert.equal(await findOpenFoodFactsProduct("123456789012", notFoundFetch), null);

  const errorFetch = async () => ({ ok: false, status: 503 });
  await assert.rejects(
    () => findOpenFoodFactsProduct("123456789012", errorFetch),
    /Open Food Facts returned 503/
  );
});

test("catalog 404 responses are misses, while 503 remains an outage", async () => {
  const missingFetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  assert.equal(await findOpenFoodFactsProduct("4792029000210", missingFetch), null);

  const outageFetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(
    () => findOpenFoodFactsProduct("4792029000210", outageFetch),
    /Open Food Facts returned 503/
  );
});