import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBarcodeLookupResult,
  isValidBarcode,
} from "../services/barcodeCatalog.js";

test("accepts supported UPC and EAN barcode lengths only", () => {
  for (const barcode of ["12345670", "123456789012", "1234567890123", "12345678901234"]) {
    assert.equal(isValidBarcode(barcode), true);
  }
  for (const barcode of ["1234567", "123456789", "123456789012345", "abcdefgh1234"]) {
    assert.equal(isValidBarcode(barcode), false);
  }
});

test("unknown barcodes return a local catalog miss", () => {
  assert.deepEqual(buildBarcodeLookupResult("123456789012", null), {
    found: false,
    barcode: "123456789012",
  });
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