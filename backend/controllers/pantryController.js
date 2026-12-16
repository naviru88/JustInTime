import PantryItem from "../models/PantryItem.js";
import { estimateShelfLifeDays, expiryDateFromToday } from "../services/shelfLifeEstimator.js";
import {
  buildBarcodeLookupResult,
  findOpenFoodFactsProduct,
  findSavedBarcodeProduct,
  findUPCItemDBProduct,
  isValidBarcode,
  saveBarcodeProduct,
} from "../services/barcodeCatalog.js";
import { identifyPantryItemsFromPhotos } from "../services/visionService.js";

const MAX_BATCH_ITEMS = 50;
const VALID_SOURCES = new Set(["manual", "barcode", "image"]);

const normalizePantryItem = (input, userId) => {
  if (!input || typeof input !== "object" || !String(input.name || "").trim()) {
    return { error: "Every pantry item needs a name." };
  }
  const quantity = input.quantity === "" || input.quantity === undefined || input.quantity === null ? 1 : Number(input.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { error: `Quantity for "${String(input.name).trim()}" must be greater than zero.` };
  }
  const expiryDate = input.expiryDate || null;
  if (expiryDate && Number.isNaN(Date.parse(expiryDate))) {
    return { error: `Expiry date for "${String(input.name).trim()}" is invalid.` };
  }
  const source = VALID_SOURCES.has(input.source) ? input.source : input.barcode ? "barcode" : "manual";
  const confidence = input.confidence === "" || input.confidence === undefined || input.confidence === null ? null : Number(input.confidence);

  return {
    value: {
      user: userId,
      name: String(input.name).trim(),
      quantity,
      unit: typeof input.unit === "string" ? input.unit.trim() : "",
      expiryDate,
      expiryDateEstimated: expiryDate ? input.expiryDateEstimated === true : null,
      barcode: input.barcode ? String(input.barcode).trim() : null,
      source,
      confidence: Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : null,
      category: typeof input.category === "string" ? input.category.trim().toLowerCase() : "",
    },
  };
};

export const getPantryItems = async (req, res, next) => {
  try {
    const items = await PantryItem.find({ user: req.user._id }).sort({ expiryDate: 1 });
    res.json(items);
  } catch (err) {
    next(err);
  }
};

export const addPantryItem = async (req, res, next) => {
  try {
    const normalized = normalizePantryItem(req.body, req.user._id);
    if (normalized.error) return res.status(400).json({ message: normalized.error });
    const item = await PantryItem.create(normalized.value);
    await saveBarcodeProduct(req.user._id, normalized.value);
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
};

export const addPantryItems = async (req, res, next) => {
  try {
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "Choose at least one pantry item to add." });
    }
    if (items.length > MAX_BATCH_ITEMS) {
      return res.status(400).json({ message: `A batch can contain at most ${MAX_BATCH_ITEMS} items.` });
    }

    const results = { success: [], failed: [] };

    for (const item of items) {
      const normalized = normalizePantryItem(item, req.user._id);
      if (normalized.error) {
        results.failed.push({ item, error: normalized.error });
        continue;
      }
      try {
        const created = await PantryItem.create(normalized.value);
        await saveBarcodeProduct(req.user._id, normalized.value);
        results.success.push(created);
      } catch (dbErr) {
        results.failed.push({ item, error: "Database rejected this item." });
      }
    }

    if (results.success.length === 0) {
      return res.status(400).json({ message: "All items failed validation.", details: results.failed });
    }

    res.status(201).json(results);
  } catch (err) {
    next(err);
  }
};

export const lookupBarcode = async (req, res, next) => {
  try {
    const barcode = String(req.params.barcode || req.body?.barcode || "").trim();
    if (!isValidBarcode(barcode)) {
      return res.status(400).json({ message: "Enter a valid 8, 12, 13, or 14 digit food barcode." });
    }

    let product = await findSavedBarcodeProduct(req.user._id, barcode);
    let catalogUnavailable = false;
    if (!product) {
      const previousItem = await PantryItem.findOne({ user: req.user._id, barcode }).sort({ updatedAt: -1 });
      if (previousItem) {
        product = {
          name: previousItem.name,
          category: previousItem.category,
        };
        await saveBarcodeProduct(req.user._id, { ...product, barcode });
      }
    }

    if (!product) {
      try {
        product = await findOpenFoodFactsProduct(barcode);
        if (product) await saveBarcodeProduct(req.user._id, { ...product, barcode });
      } catch (catalogError) {
        catalogUnavailable = true;
        console.warn("OPEN FOOD FACTS LOOKUP ERROR:", catalogError.message);
      }
    }

    if (!product) {
      try {
        product = await findUPCItemDBProduct(barcode);
        if (product) await saveBarcodeProduct(req.user._id, { ...product, barcode });
      } catch (catalogError) {
        catalogUnavailable = true;
        console.warn("UPCITEMDB LOOKUP ERROR:", catalogError.message);
      }
    }

    res.json({
      ...buildBarcodeLookupResult(barcode, product, req.body?.today),
      ...(catalogUnavailable ? { catalogUnavailable: true } : {}),
    });
  } catch (err) {
    next(err);
  }
};

export const updatePantryItem = async (req, res, next) => {
  try {
    const body = req.body || {};
    const updates = {};

    if (Object.hasOwn(body, "name")) {
      if (typeof body.name !== "string" || !body.name.trim()) {
        return res.status(400).json({ message: "Ingredient name is required." });
      }
      updates.name = body.name.trim();
    }
    if (Object.hasOwn(body, "quantity")) {
      const quantity = Number(body.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return res.status(400).json({ message: "Quantity must be greater than zero." });
      }
      updates.quantity = quantity;
    }
    if (Object.hasOwn(body, "unit")) {
      if (typeof body.unit !== "string") {
        return res.status(400).json({ message: "Unit must be text." });
      }
      updates.unit = body.unit.trim();
    }
    if (Object.hasOwn(body, "expiryDate")) {
      const expiryDate = body.expiryDate || null;
      if (expiryDate && Number.isNaN(Date.parse(expiryDate))) {
        return res.status(400).json({ message: "Expiry date is invalid." });
      }
      updates.expiryDate = expiryDate;
    }
    if (Object.hasOwn(body, "expiryDateEstimated")) {
      if (body.expiryDateEstimated !== null && typeof body.expiryDateEstimated !== "boolean") {
        return res.status(400).json({ message: "Expiry estimate status is invalid." });
      }
      updates.expiryDateEstimated = updates.expiryDate === null ? null : body.expiryDateEstimated;
    } else if (Object.hasOwn(body, "expiryDate")) {
      updates.expiryDateEstimated = updates.expiryDate ? false : null;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "Provide at least one pantry field to update." });
    }

    const item = await PantryItem.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      updates,
      { new: true, runValidators: true }
    );
    if (!item) return res.status(404).json({ message: "Item not found" });
    if (item.barcode) {
      await saveBarcodeProduct(req.user._id, {
        barcode: item.barcode,
        name: updates.name || item.name,
        category: updates.category || item.category,
      });
    }
    res.json(item);
  } catch (err) {
    next(err);
  }
};

export const deletePantryItem = async (req, res, next) => {
  try {
    const item = await PantryItem.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!item) return res.status(404).json({ message: "Item not found" });
    res.json({ message: "Item removed" });
  } catch (err) {
    next(err);
  }
};

export const recognizePantryPhotos = async (req, res, next) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ message: "At least one photo file is required" });
    }
    if (req.files.reduce((total, file) => total + file.size, 0) > 4 * 1024 * 1024) {
      return res.status(413).json({ message: "Photo batch is too large. Choose fewer or smaller photos." });
    }

    const photos = req.files.map((f) => ({ data: f.buffer, mimeType: f.mimetype }));

    let detected;
    try {
      detected = await identifyPantryItemsFromPhotos(photos);
    } catch (visionErr) {
      console.error("VISION ERROR:", visionErr);
      return res.status(502).json({ 
        message: `Vision Error: ${visionErr.message || "Unknown error"}` 
      });
    }

    const items = detected.map((item) => {
      const hasVisibleExpiryDate = Boolean(item.expiryDate);
      const shelfLifeDays = estimateShelfLifeDays(item.category, item.name);
      return {
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        expiryDate: item.expiryDate || expiryDateFromToday(shelfLifeDays, req.body?.today),
        expiryDateEstimated: !hasVisibleExpiryDate,
        source: "image",
        confidence: item.confidence,
        category: item.category,
      };
    });

    res.json({ items });
  } catch (err) {
    next(err);
  }
};
