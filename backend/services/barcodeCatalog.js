import BarcodeProduct from "../models/BarcodeProduct.js";
import { estimateShelfLifeDays, expiryDateFromToday } from "./shelfLifeEstimator.js";

export const isValidBarcode = (barcode) => /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(barcode);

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
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    console.error("BARCODE CATALOG ERROR:", error);
  }
};