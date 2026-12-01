import mongoose from 'mongoose';

const labelItemSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  name: { type: String, required: true },
  sku: { type: String, required: true },
  barcode: { type: String, required: true },
  regularPrice: { type: Number, required: true, min: 0 },
  sellingPrice: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1 }
}, { _id: false });

const labelTemplateSchema = new mongoose.Schema({}, { _id: false, strict: false });

const labelBatchSchema = new mongoose.Schema({
  batchId: { type: String, required: true, unique: true, index: true },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true, index: true },
  status: { type: String, enum: ['generated', 'print_requested', 'submitted'], default: 'generated' },
  templateVersion: { type: String, required: true, default: '50x25-v1' },
  template: { type: labelTemplateSchema, required: true },
  totalLabels: { type: Number, required: true, min: 1 },
  items: { type: [labelItemSchema], required: true }
}, { timestamps: true, versionKey: false });

export const LabelBatch = mongoose.model('LabelBatch', labelBatchSchema);
