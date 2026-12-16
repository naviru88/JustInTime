import mongoose from "mongoose";

const barcodeProductSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    barcode: {
      type: String,
      required: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    category: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    imageUrl: {
      type: String,
      default: "",
      trim: true,
    },
  },
  { timestamps: true }
);

barcodeProductSchema.index({ user: 1, barcode: 1 }, { unique: true });

export default mongoose.model("BarcodeProduct", barcodeProductSchema);