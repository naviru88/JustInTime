import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType, NotFoundException } from "@zxing/library";

// Camera-based barcode scanner. Both live scanning AND decoding an uploaded
// photo use zxing-js (a pure-JS decoder working off a canvas), not the
// browser-native BarcodeDetector API — that API doesn't exist in Android's
// System WebView (what a Capacitor app actually renders with), so live
// scanning would silently never detect anything there even though it works
// fine in a desktop Chrome tab. Using the same decoder for both paths means
// "works in the browser" and "works in the app" are the same code path.
const HINTS = new Map([
  [DecodeHintType.TRY_HARDER, true],
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.CODE_93,
      BarcodeFormat.CODABAR,
      BarcodeFormat.ITF,
    ],
  ],
]);

export default function BarcodeScanner({ onDetect, onDetectBatch, onClose }) {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const detectedRef = useRef(false);
  const zxingReaderRef = useRef(null);
  const onDetectRef = useRef(onDetect);
  const onDetectBatchRef = useRef(onDetectBatch);
  onDetectRef.current = onDetect;
  onDetectBatchRef.current = onDetectBatch;

  const [cameraError, setCameraError] = useState(null);
  const [manualCode, setManualCode] = useState("");
  const photoInputRef = useRef(null);
  const [photoDecoding, setPhotoDecoding] = useState(null); // null | "Reading..." string | { error }

  const getZxingReader = () => {
    if (!zxingReaderRef.current) zxingReaderRef.current = new BrowserMultiFormatReader(HINTS);
    return zxingReaderRef.current;
  };

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      try {
        // decodeFromConstraints handles getUserMedia + attaching the stream
        // to the video element itself, then calls back on every decode
        // attempt (found or not) until we stop it.
        const controls = await getZxingReader().decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } } },
          videoRef.current,
          (result, error) => {
            if (cancelled || detectedRef.current) return;
            if (result) {
              detectedRef.current = true;
              controlsRef.current?.stop();
              onDetectRef.current(result.getText());
            } else if (error && !(error instanceof NotFoundException)) {
              // NotFoundException fires on every frame with no barcode in
              // view — that's normal and expected, not an error to surface.
            }
          }
        );
        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err.name === "NotAllowedError"
              ? "Camera access was denied. Enter the barcode number instead."
              : "Couldn't access the camera. Enter the barcode number instead."
          );
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, []);

  // Decodes one image file to a barcode string, or null if none was found.
  const decodePhoto = async (file) => {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      const loaded = new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      });
      image.src = url;
      await loaded;

      // Product photos are frequently downscaled or have the barcode off-center.
      const maxDimension = 1800;
      const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      if (typeof globalThis.BarcodeDetector === "function") {
        try {
          const detector = new globalThis.BarcodeDetector();
          const results = await detector.detect(canvas);
          if (results.length) return results[0].rawValue;
        } catch {
          // Use ZXing when the browser API or image format is unsupported.
        }
      }

      const reader = getZxingReader();
      const candidates = [canvas];
      for (const angle of [90, 180, 270]) {
        const rotatedCanvas = document.createElement("canvas");
        const sideways = angle === 90 || angle === 270;
        rotatedCanvas.width = sideways ? canvas.height : canvas.width;
        rotatedCanvas.height = sideways ? canvas.width : canvas.height;
        const rotatedContext = rotatedCanvas.getContext("2d", { willReadFrequently: true });
        rotatedContext.translate(rotatedCanvas.width / 2, rotatedCanvas.height / 2);
        rotatedContext.rotate((angle * Math.PI) / 180);
        rotatedContext.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
        candidates.push(rotatedCanvas);
      }

      const tileWidth = Math.ceil(canvas.width * 0.65);
      const tileHeight = Math.ceil(canvas.height * 0.65);
      for (const x of [0, canvas.width - tileWidth]) {
        for (const y of [0, canvas.height - tileHeight]) {
          const tile = document.createElement("canvas");
          const tileScale = Math.min(2, maxDimension / Math.max(tileWidth, tileHeight));
          tile.width = Math.ceil(tileWidth * tileScale);
          tile.height = Math.ceil(tileHeight * tileScale);
          tile.getContext("2d", { willReadFrequently: true }).drawImage(
            canvas,
            x,
            y,
            tileWidth,
            tileHeight,
            0,
            0,
            tile.width,
            tile.height
          );
          candidates.push(tile);
        }
      }

      for (const candidate of candidates) {
        try {
          const result = await reader.decodeFromCanvas(candidate);
          return result.getText();
        } catch (error) {
          if (!(error instanceof NotFoundException)) throw error;
        }
      }

      return null;
    } catch (err) {
      if (err instanceof NotFoundException) return null;
      throw err;
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (manualCode.trim()) onDetectRef.current(manualCode.trim());
  };

  const handlePhotoPick = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ""; // allow picking the same file(s) again after a miss

    if (files.length === 0) return;

    setPhotoDecoding(files.length > 1 ? `Reading ${files.length} photos...` : "Reading photo...");
    try {
      const codes = [];
      let unreadable = 0;
      let imageReadFailed = false;
      for (const file of files) {
        try {
          const code = await decodePhoto(file);
          if (code) codes.push(code);
          else unreadable += 1;
        } catch {
          unreadable += 1;
          imageReadFailed = true;
        }
      }

      if (files.length === 1) {
        if (codes.length === 1) {
          detectedRef.current = true;
          controlsRef.current?.stop();
          onDetectRef.current(codes[0]);
        } else if (imageReadFailed) {
          setPhotoDecoding({ error: "Couldn't read that photo. Try a different image file." });
        } else {
          setPhotoDecoding({ error: "Couldn't find a barcode in that photo. Try a clearer, closer shot." });
        }
      } else if (codes.length === 0) {
        setPhotoDecoding({
          error: imageReadFailed
            ? "Couldn't read one or more photos. Try different image files."
            : "Couldn't find a barcode in any of those photos.",
        });
      } else {
        detectedRef.current = true;
        controlsRef.current?.stop();
        onDetectBatchRef.current({ codes, unreadable });
      }
    } finally {
      setPhotoDecoding((prev) => (prev && prev.error ? prev : null));
    }
  };

  const photoError = photoDecoding && typeof photoDecoding === "object" ? photoDecoding.error : null;
  const photoLabel = typeof photoDecoding === "string" ? photoDecoding : "🖼️ Upload photo(s) of a barcode";

  return (
    <div className="scanner-overlay" onClick={onClose}>
      <div className="scanner-modal" onClick={(e) => e.stopPropagation()}>
        <div className="scanner-header">
          <span>Scan a barcode</span>
          <button type="button" className="scanner-close" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>

        {!cameraError && (
          <div className="scanner-video-wrap">
            <video ref={videoRef} className="scanner-video" muted playsInline />
            <div className="scanner-frame" />
          </div>
        )}

        {cameraError && (
          <form className="scanner-manual" onSubmit={handleManualSubmit}>
            <p className="scanner-manual-hint">{cameraError}</p>
            <input
              type="text"
              inputMode="numeric"
              placeholder="Enter barcode number"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              autoFocus
            />
            <button type="submit" disabled={!manualCode.trim()}>
              Look up
            </button>
          </form>
        )}

        <div className="scanner-divider">or</div>
        <div className="scanner-upload">
          <button
            type="button"
            className="scanner-upload-btn"
            onClick={() => photoInputRef.current?.click()}
            disabled={typeof photoDecoding === "string"}
          >
            {photoLabel}
          </button>
          <p className="scanner-upload-hint">Pick one photo to scan it now, or several to add them all at once.</p>
          {photoError && <p className="scanner-upload-hint is-error">{photoError}</p>}
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handlePhotoPick}
            hidden
          />
        </div>
      </div>
    </div>
  );
}
