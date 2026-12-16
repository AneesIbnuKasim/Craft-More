import { Router } from 'express';
import { asyncHandler } from '../utils/http.js';
import { adjustStock, createProduct, getProductByBarcode, listProducts, updateProduct } from '../services/productService.js';
import { createLabelBatch, getLabelBatch, getProductLabel, listLabelBatches, markLabelBatchSubmitted, previewLabels } from '../services/labelService.js';

export const productRouter = Router();

productRouter.get('/products', asyncHandler(async (req, res) => res.json(await listProducts(req.query))));
productRouter.get('/barcode/:barcode', asyncHandler(async (req, res) => res.json({ product: await getProductByBarcode(req.params.barcode) })));
productRouter.get('/labels/history', asyncHandler(async (req, res) => res.json(await listLabelBatches(req.ownerId, req.query))));
productRouter.get('/labels/history/:id', asyncHandler(async (req, res) => res.json(await getLabelBatch(req.params.id, req.ownerId))));
productRouter.post('/labels/history/:id/submitted', asyncHandler(async (req, res) => res.json(await markLabelBatchSubmitted(req.params.id, req.ownerId))));
productRouter.post('/labels/preview', asyncHandler(async (req, res) => res.json(await previewLabels(req.body?.items, req.body?.template))));
productRouter.post('/labels', asyncHandler(async (req, res) => res.status(201).json(await createLabelBatch(req.body?.items, req.ownerId, req.body?.template))));
productRouter.get('/:id/label', asyncHandler(async (req, res) => res.json(await getProductLabel(req.params.id))));
productRouter.post('/', asyncHandler(async (req, res) => res.status(201).json({ product: await createProduct(req.body ?? {}) })));
productRouter.put('/:id', asyncHandler(async (req, res) => res.json({ product: await updateProduct(req.params.id, req.body ?? {}) })));
productRouter.post('/:id/stock', asyncHandler(async (req, res) => res.json({ product: await adjustStock(req.params.id, req.body?.quantity, req.body?.reason) })));
