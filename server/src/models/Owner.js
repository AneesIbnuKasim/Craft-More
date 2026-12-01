import mongoose from 'mongoose';

const labelTemplateSchema = new mongoose.Schema({
  shopName: { type: String, default: 'CRAFT & MORE', trim: true, maxlength: 80 },
  showSku: { type: Boolean, default: true },
  showRegularPrice: { type: Boolean, default: true },
  showSellingPrice: { type: Boolean, default: true },
  nameFontSize: { type: Number, default: 9, min: 6, max: 18 },
  priceFontSize: { type: Number, default: 11, min: 8, max: 20 },
  barcodeHeight: { type: Number, default: 8, min: 5, max: 14 },
  barcodeWidth: { type: Number, default: 44, min: 30, max: 48 },
  alignment: { type: String, enum: ['left', 'center', 'right'], default: 'center' },
  margin: { type: Number, default: 2, min: 0, max: 5 }
}, { _id: false });

const ownerSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  labelTemplate: { type: labelTemplateSchema, default: () => ({}) },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });

export const Owner = mongoose.model('Owner', ownerSchema);
