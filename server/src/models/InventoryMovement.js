import mongoose from 'mongoose';

const inventoryMovementSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  type: { type: String, enum: ['opening', 'sale', 'sale_reversal', 'adjustment'], required: true },
  quantity: { type: Number, required: true },
  stockAfter: { type: Number, required: true, min: 0 },
  billId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bill', index: true },
  reason: { type: String, trim: true, maxlength: 300 },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

inventoryMovementSchema.index({ productId: 1, createdAt: -1 });

export const InventoryMovement = mongoose.model('InventoryMovement', inventoryMovementSchema);
