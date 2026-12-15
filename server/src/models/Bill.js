import mongoose from 'mongoose';

const billSchema = new mongoose.Schema({
  billNumber: { type: String, required: true, unique: true, index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  billDate: { type: Date, required: true, index: true },
  reportingMonth: { type: String, required: true, index: true },
  eligibleProductAmount: { type: Number, required: true, min: 0 },
  excludedProductAmount: { type: Number, required: true, min: 0 },
  manualAmount: { type: Number, default: 0, min: 0 },
  grossTotal: { type: Number, required: true, min: 0 },
  discountMode: { type: String, enum: ['tier', 'custom', 'none'], default: 'tier' },
  customDiscountType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
  customDiscountValue: { type: Number, min: 0, default: 0 },
  discountPercentage: { type: Number, required: true, min: 0, max: 100 },
  discountAmount: { type: Number, required: true, min: 0 },
  finalPayableAmount: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['valid', 'cancelled'], default: 'valid', index: true },
  idempotencyKey: { type: String, required: true, unique: true, index: true },
  requestHash: { type: String, required: true },
  lineItems: [{
    type: { type: String, enum: ['product', 'manual'], default: 'product' },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    name: { type: String, required: true },
    barcode: { type: String, default: '' },
    category: { type: String, enum: ['eligible', 'excluded', 'manual'], required: true },
    quantity: { type: Number, required: true, min: 1 },
    regularUnitPrice: { type: Number, required: true, min: 0 },
    specialUnitPrice: { type: Number, required: true, min: 0 },
    unitPrice: { type: Number, required: true, min: 0 },
    specialSaving: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 }
  }],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });

billSchema.index({ customerId: 1, billDate: -1 });

export const Bill = mongoose.model('Bill', billSchema);
