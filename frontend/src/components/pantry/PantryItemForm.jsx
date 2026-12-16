import { useCallback, useEffect, useRef, useState } from "react";
import BarcodeScanner from "./BarcodeScanner.jsx";
import ScanResultOverlay from "./ScanResultOverlay.jsx";
import { lookupBarcode, recognizePantryPhotos } from "../../services/api.js";

export default function PantryItemForm({ onAdd, onBarcodeBatch, onPhotoScan }) {
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [expiryDateEstimated, setExpiryDateEstimated] = useState(false);
  const [barcode, setBarcode] = useState(null);
  const [category, setCategory] = useState("");

  const photoInputRef = useRef(null);
  const cameraPhotoInputRef = useRef(null);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  
  const [lookupStatus, setLookupStatus] = useState(null);
  const [batchStatus, setBatchStatus] = useState(null);
  const [recognizing, setRecognizing] = useState(false);
  const [savingManual, setSavingManual] = useState(false);
  const [scanResult, setScanResult] = useState(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [menuOpen]);

  const resetForm = () => {
    setName("");
    setQuantity("");
    setUnit("");
    setExpiryDate("");
    setExpiryDateEstimated(false);
    setBarcode(null);
    setCategory("");
    setLookupStatus(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim() || savingManual) return;

    const item = {
      name: name.trim(),
      quantity: quantity ? Number(quantity) : 1,
      unit: unit.trim(),
      expiryDate: expiryDate || null,
      expiryDateEstimated: expiryDate ? expiryDateEstimated : null,
      barcode,
      category,
    };
    setSavingManual(true);
    try {
      await onAdd(item);
      resetForm();
      setBatchStatus(`Added ${item.name} to your pantry.`);
    } catch {
      setBatchStatus("The item couldn't be saved. Check your connection and try again.");
    } finally {
      setSavingManual(false);
    }
  };

  const handleDetected = useCallback(
    async (code) => {
      setScannerOpen(false);
      setBatchStatus(null);
      setBarcode(code);
      setLookupStatus("loading");

      let result;
      try {
        result = await lookupBarcode(code);
      } catch (error) {
        if (error.response?.status === 400) {
          setLookupStatus("invalid");
          return;
        }
        setLookupStatus("error");
        return;
      }

      if (!result.found) {
        setLookupStatus(result.catalogUnavailable ? "catalog-unavailable" : "not-found");
        return;
      }

      setLookupStatus(null);
      setScanResult({ ...result, estimatedExpiry: result.expiryDateEstimated });
    },
    []
  );

  const handleAddScannedProduct = async () => {
    if (!scanResult || savingManual) return;
    setSavingManual(true);
    try {
      await onAdd({
        name: scanResult.name,
        quantity: scanResult.quantity ?? 1,
        unit: scanResult.unit || "",
        expiryDate: scanResult.expiryDate || null,
        expiryDateEstimated: scanResult.expiryDate ? scanResult.expiryDateEstimated : null,
        barcode: scanResult.barcode,
        category: scanResult.category || "pantry",
        source: "barcode",
      });
      const addedName = scanResult.name;
      setScanResult(null);
      resetForm();
      setBatchStatus(`Added ${addedName} to your pantry.`);
    } catch {
      setBatchStatus("The scanned product couldn't be saved. Check your connection and try again.");
    } finally {
      setSavingManual(false);
    }
  };

  const handleEditScannedProduct = () => {
    if (!scanResult) return;
    setName(scanResult.name);
    setQuantity(String(scanResult.quantity ?? 1));
    setUnit(scanResult.unit || "");
    setExpiryDate(scanResult.expiryDate || "");
    setExpiryDateEstimated(scanResult.expiryDateEstimated === true);
    setBarcode(scanResult.barcode);
    setCategory(scanResult.category || "");
    setScanResult(null);
  };

  const handleDetectedBatch = useCallback(
    async (codes) => {
      setScannerOpen(false);
      setLookupStatus(null);
      setBatchStatus(null);

      if (onBarcodeBatch) {
        onBarcodeBatch(codes);
      }
    },
    [onBarcodeBatch]
  );

  const handlePhotoScanChange = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    setBatchStatus(null);
    setRecognizing(true);
    
    try {
      const items = await recognizePantryPhotos(files);
      if (onPhotoScan) {
        onPhotoScan(items);
      }
    } catch (error) {
      setBatchStatus(error.message);
    } finally {
      setRecognizing(false);
    }
  };

  return (
    <>
      <form className="pantry-form" onSubmit={handleSubmit}>
        <div className="scan-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="scan-button"
            onClick={() => setMenuOpen((o) => !o)}
            title="Scan a barcode or a photo of your fridge/pantry"
            disabled={recognizing}
          >
            📷 {recognizing ? "Analyzing..." : "Scan"}
          </button>

          {menuOpen && (
            <div className="scan-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setScannerOpen(true);
                }}
              >
                📷 Scan barcode
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  cameraPhotoInputRef.current?.click();
                }}
              >
                📷 Take pantry photo
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  photoInputRef.current?.click();
                }}
              >
                🖼️ Choose from gallery
              </button>
            </div>
          )}

          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            onChange={handlePhotoScanChange}
            hidden
          />
          <input
            ref={cameraPhotoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            capture="environment"
            multiple
            onChange={handlePhotoScanChange}
            hidden
          />
        </div>

        <input
          placeholder="Ingredient (e.g. tomato)"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (barcode) setLookupStatus(null);
          }}
          required
        />
        <input
          placeholder="Qty"
          type="number"
          min="0.01"
          step="any"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <input
          placeholder="Unit (g, cup...)"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
        />
        <input
          type="date"
          value={expiryDate}
          onChange={(e) => {
            setExpiryDate(e.target.value);
            setExpiryDateEstimated(false);
          }}
        />
        <button type="submit" disabled={savingManual}>
          {savingManual ? "Adding..." : "Add"}
        </button>
      </form>

      {lookupStatus && (
        <p className={`scan-status scan-status-${lookupStatus}`}>
          {lookupStatus === "loading" && "Looking up product details..."}
          {lookupStatus === "invalid" && `Barcode ${barcode} isn't a supported numeric barcode length. Try scanning it again or enter a valid number manually.`}
          {lookupStatus === "not-found" && `Barcode ${barcode} wasn't found in the available online catalogs. Enter its details once to remember it.`}
          {lookupStatus === "catalog-unavailable" && "The available catalogs couldn't confirm this barcode. You can enter the details now and save it for future scans."}
          {lookupStatus === "error" &&
            "Couldn't look up this product. The scan is kept; you can enter its details manually."}
        </p>
      )}

      {batchStatus && <p className="scan-status">{batchStatus}</p>}

      {scannerOpen && (
        <BarcodeScanner
          onDetect={handleDetected}
          onDetectBatch={handleDetectedBatch}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {scanResult && (
        <ScanResultOverlay
          product={scanResult}
          onAdd={handleAddScannedProduct}
          onEditManually={handleEditScannedProduct}
          onClose={() => setScanResult(null)}
          adding={savingManual}
        />
      )}
    </>
  );
}
