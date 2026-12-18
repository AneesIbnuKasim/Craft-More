import { useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import JsBarcode from "jsbarcode";
import { api } from "./lib/api.js";
import { formatRupees } from "./utils/currency.js";
import { ProductEditor } from "./ProductEditor.jsx";
import {
  LabelRenderer,
  labelDefaults,
  labelPrintCss,
} from "./LabelRenderer.jsx";
import { barcodeOptions } from "./barcodeFormat.js";
import { printerService } from "./services/printerService.js";
import {
  createLabelPdf,
  downloadPdf,
  isShareCancellation,
  openPdf,
  sharePdf,
} from "./pdfExport.js";

const PAGE_SIZE = 12;
const defaultTemplate = labelDefaults;
const NATIVE_PRINT_TIMEOUT_MS = 30_000;

const withTimeout = (promise, milliseconds, message) =>
  new Promise((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error(message)),
      milliseconds,
    );
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
const Money = ({ value }) => <span>{formatRupees(value)}</span>;
const Empty = ({ children }) => <div className="empty">{children}</div>;
const Button = ({ children, variant = "primary", ...props }) => (
  <button className={`button ${variant}`} {...props}>
    {children === "Clear queue" ? "Clear all" : children}
  </button>
);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
const NATIVE_LABEL_WIDTH = 384;
const NATIVE_LABEL_HEIGHT = 192;
const CSS_MM_WIDTH = (50 * 96) / 25.4;

export const renderLabelToBitmap = (
  item,
  template,
  width = NATIVE_LABEL_WIDTH,
  height = NATIVE_LABEL_HEIGHT,
) =>
  new Promise((resolve, reject) => {
    const staging = document.createElement("div");
    staging.innerHTML = renderToStaticMarkup(
      <LabelRenderer item={item} template={template} />,
    );
    staging.querySelectorAll("svg.label-barcode").forEach((svg) => {
      const value = svg.getAttribute("aria-label")?.replace(/^Barcode /, "");
      if (value)
        JsBarcode(svg, value, barcodeOptions(value, template.barcodeHeight));
    });
    const markup = staging.innerHTML;
    staging.remove();
    const scale = width / CSS_MM_WIDTH;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:50mm;height:25mm;transform:scale(${scale});transform-origin:top left;background:#fff"><style>${labelPrintCss}</style>${markup}</div></foreignObject></svg>`;
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context)
          throw new Error("Canvas rendering is unavailable on this device.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL("image/png"));
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () =>
      reject(
        new Error("The label could not be rasterized for the PSF20 printer."),
      );
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });

export const printLabels = (labels, template, title = "Craft&More labels") =>
  new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("title", title);
    frame.style.cssText =
      "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
    document.body.appendChild(frame);
    const staging = document.createElement("div");
    staging.innerHTML = labels
      .map((item) =>
        renderToStaticMarkup(<LabelRenderer item={item} template={template} />),
      )
      .join("");
    staging.querySelectorAll("svg.label-barcode").forEach((svg) => {
      const value = svg.getAttribute("aria-label")?.replace(/^Barcode /, "");
      if (value)
        JsBarcode(svg, value, barcodeOptions(value, template.barcodeHeight));
    });
    const markup = staging.innerHTML;
    staging.remove();
    const cleanup = () => {
      window.setTimeout(() => frame.remove(), 1200);
    };
    frame.onload = () => {
      window.setTimeout(() => {
        try {
          frame.contentWindow.focus();
          frame.contentWindow.print();
          cleanup();
          resolve();
        } catch (error) {
          cleanup();
          reject(error);
        }
      }, 350);
    };
    frame.srcdoc = `<html><head><title>${esc(title)}</title><style>@page{size:58mm auto;margin:0}body{margin:0;padding:4mm;background:#eee}${labelPrintCss}</style></head><body><div class="label-sheet">${markup}</div></body></html>`;
  });

function LabelCard({
  item,
  onRemove,
  onQuantity,
  onEdit,
  onEditProduct,
  onPrint,
  changed,
  busy,
}) {
  return (
    <div className="label-queue-item">
      <div>
        <strong>{item.name}</strong>
        <small>
          {item.sku} · {item.barcode || "No barcode"}
        </small>
        <small>
          Label MRP <b>{formatRupees(item.regularPrice)}</b> · Label price{" "}
          <b>{formatRupees(item.sellingPrice)}</b>
        </small>
        {changed && (
          <small className="discount-text">
            Product data changed since added
          </small>
        )}
        <div className="button-row">
          <button
            className="text-button"
            type="button"
            onClick={() => onEditProduct(item)}
          >
            Edit product
          </button>
          <button
            className="text-button"
            type="button"
            onClick={() => onEdit(item)}
          >
            Edit label prices
          </button>
          <button
            className="text-button"
            type="button"
            onClick={() => onPrint(item)}
            disabled={busy}
          >
            Print this
          </button>
        </div>
      </div>
      <label className="field">
        <span>Copies</span>
        <input
          type="number"
          min="1"
          max="100"
          value={item.quantity}
          onChange={(event) => onQuantity(item.productId, event.target.value)}
        />
      </label>
      <button
        className="icon-button"
        type="button"
        onClick={() => onRemove(item.productId)}
        aria-label={`Remove ${item.name}`}
      >
        ×
      </button>
    </div>
  );
}

function PreviewLabel({ item, zoom, template }) {
  return (
    <div className="preview-scale" style={{ transform: `scale(${zoom})` }}>
      <LabelRenderer item={item} template={template} preview />
    </div>
  );
}

export function LabelPrinting() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [catalogue, setCatalogue] = useState({ items: [], total: 0, pages: 0 });
  const [selected, setSelected] = useState(new Set());
  const [queue, setQueue] = useState([]);
  const [history, setHistory] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [template, setTemplate] = useState(defaultTemplate);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [autocompleteOpen, setAutocompleteOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [editingProduct, setEditingProduct] = useState(null);
  const [editingLabel, setEditingLabel] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const printInProgress = useRef(false);
  const [pdfExport, setPdfExport] = useState(null);
  const native = printerService.isNative();
  const loadProducts = async () => {
    try {
      setError(null);
      setCatalogue(
        await api.products(
          `?q=${encodeURIComponent(query.trim())}&page=${page}&limit=${PAGE_SIZE}`,
        ),
      );
    } catch (err) {
      setError(err);
    }
  };
  const loadHistory = async () => {
    try {
      setHistory(await api.labelBatches("?limit=10"));
    } catch (err) {
      setError(err);
    }
  };
  useEffect(() => {
    const timer = setTimeout(loadProducts, 250);
    return () => clearTimeout(timer);
  }, [query, page]);
  useEffect(() => {
    loadHistory();
    api
      .labelTemplate()
      .then(({ template: saved }) =>
        setTemplate((current) => ({ ...current, ...saved })),
      )
      .catch(setError);
  }, []);
  const pageIds = useMemo(
    () => catalogue.items.map((item) => String(item._id)),
    [catalogue.items],
  );
  const allOnPage =
    pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const totalLabels = queue.reduce(
    (sum, item) => sum + Number(item.quantity),
    0,
  );
  const togglePage = () =>
    setSelected((current) => {
      const next = new Set(current);
      pageIds.forEach((id) => (allOnPage ? next.delete(id) : next.add(id)));
      return next;
    });
  const queueProduct = (item) =>
    setQueue((current) =>
      current.some((queued) => String(queued.productId) === String(item._id))
        ? current
        : [
            ...current,
            {
              productId: item._id,
              name: item.name,
              sku: item.sku,
              barcode: item.barcode,
              sellingPrice: item.specialPrice,
              regularPrice: item.price,
              sourceUpdatedAt: item.updatedAt,
              priceOverride: false,
              quantity: 1,
            },
          ],
    );
  const addSelected = () => {
    catalogue.items
      .filter((item) => selected.has(String(item._id)))
      .forEach(queueProduct);
    setNotice("Selected products added to the label queue.");
  };
  const addSuggestion = (item) => {
    queueProduct(item);
    setSelected((current) => new Set(current).add(String(item._id)));
    setQuery("");
    setAutocompleteOpen(true);
    setHighlighted(0);
  };
  const updateQuantity = (productId, value) =>
    setQueue((current) =>
      current.map((item) =>
        String(item.productId) === String(productId)
          ? {
              ...item,
              quantity: Math.max(1, Math.min(100, Number(value) || 1)),
            }
          : item,
      ),
    );
  const remove = (productId) =>
    setQueue((current) =>
      current.filter((item) => String(item.productId) !== String(productId)),
    );
  const labelPayload = (items = queue) =>
    items.map(
      ({ productId, quantity, regularPrice, sellingPrice, priceOverride }) => ({
        productId,
        quantity,
        ...(priceOverride ? { regularPrice, sellingPrice } : {}),
      }),
    );
  const printNativeLabels = async (labels, batch) => {
    const groups = new Map();
    labels.forEach((label) => {
      const key = String(label.productId);
      const current = groups.get(key);
      if (current) current.copies += 1;
      else groups.set(key, { ...label, copies: 1 });
    });
    for (const label of groups.values()) {
      const image = await renderLabelToBitmap(label, batch.template);
      const result = await withTimeout(
        printerService.printImage(image, label.copies, {
          productId: String(label.productId),
          sku: label.sku || "",
        }),
        NATIVE_PRINT_TIMEOUT_MS,
        "The PSF20 print operation timed out. Check the printer and connection before trying again.",
      );
      if (!result?.transmitted)
        throw new Error("The PSF20 did not confirm image transmission.");
    }
    await withTimeout(
      api.markLabelBatchSubmitted(batch._id),
      10_000,
      "The labels were transmitted, but print history could not be updated. Refresh and verify the batch status.",
    );
  };
  const getPreview = async () => {
    if (!queue.length)
      return setError(
        new Error("Select at least one product before previewing labels."),
      );
    if (totalLabels > 1000)
      return setError(
        new Error("A batch cannot contain more than 1,000 labels."),
      );
    setBusy(true);
    setError(null);
    try {
      const result = await api.previewLabels(labelPayload(), template);
      if (!Array.isArray(result?.labels) || result.labels.length === 0)
        throw new Error("The server returned no labels for this selection.");
      setPreview(result);
      setPreviewIndex(0);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const exportPdf = async () => {
    if (busy || !queue.length)
      return setError(
        new Error("Select at least one product before exporting labels."),
      );
    if (totalLabels > 1000)
      return setError(
        new Error("A batch cannot contain more than 1,000 labels."),
      );
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.previewLabels(labelPayload(), template);
      const blob = await createLabelPdf(
        result.labels.map((label) => ({ ...label, quantity: 1 })),
        result.template,
        renderLabelToBitmap,
      );
      const filename = `CraftMore_Labels_${new Date().toISOString().slice(0, 10)}.pdf`;
      setPdfExport({ blob, filename });
      setNotice(
        `${result.labels.length} label${result.labels.length === 1 ? "" : "s"} exported to a 50 × 25 mm PDF.`,
      );
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const openExportedPdf = async () => {
    setError(null);
    try {
      await openPdf(pdfExport.blob, pdfExport.filename);
    } catch (err) {
      setError(
        new Error(
          `Unable to open the PDF: ${err.message || "No compatible PDF viewer was found."}`,
        ),
      );
    }
  };
  const downloadExportedPdf = async () => {
    setError(null);
    try {
      const result = await downloadPdf(pdfExport.blob, pdfExport.filename);
      setNotice(
        result.location === "Downloads"
          ? `${result.filename} saved to Downloads.`
          : `${result.filename} saved to Documents.`,
      );
    } catch (err) {
      setError(
        new Error(
          `Unable to save the PDF: ${err.message || "Storage permission was not granted."}`,
        ),
      );
    }
  };
  const shareExportedPdf = async () => {
    setError(null);
    try {
      await sharePdf(pdfExport.blob, pdfExport.filename);
      setNotice("PDF shared successfully.");
    } catch (err) {
      if (!isShareCancellation(err))
        setError(
          new Error(
            `Unable to share the PDF: ${err.message || "No compatible sharing application was found."}`,
          ),
        );
    }
  };
  const submitPrint = async (items = queue, mode = "all") => {
    if (busy || printInProgress.current) return;
    const count = items.reduce((sum, item) => sum + Number(item.quantity), 0);
    if (!items.length)
      return setError(
        new Error("Select at least one product before printing labels."),
      );
    if (count > 1000)
      return setError(
        new Error("A batch cannot contain more than 1,000 labels."),
      );
    if (
      count >= 50 &&
      !window.confirm(
        `You are about to print ${count} labels across ${items.length} product${items.length === 1 ? "" : "s"}. Continue?`,
      )
    )
      return;
    printInProgress.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.createLabelBatch(labelPayload(items), template);
      if (native) {
        await printNativeLabels(result.labels, result.batch);
        setNotice(
          `${mode === "all" ? "All" : "Individual"} print batch ${result.batch.batchId} transmission completed for ${count} label${count === 1 ? "" : "s"}. Physical print confirmation is unavailable.`,
        );
      } else {
        await printLabels(
          result.labels,
          result.batch.template,
          result.batch.batchId,
        );
        setNotice(
          `${mode === "all" ? "All" : "Individual"} print batch ${result.batch.batchId} prepared: ${count} label${count === 1 ? "" : "s"}. The native print dialog is now available.`,
        );
      }
      await loadHistory();
    } catch (err) {
      setError(err);
    } finally {
      printInProgress.current = false;
      setBusy(false);
    }
  };
  const reprint = async (batchId) => {
    if (busy || printInProgress.current) return;
    printInProgress.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.labelBatch(batchId);
      if (native) {
        await printNativeLabels(result.labels, result.batch);
        setNotice(
          `Historical batch ${batchId} transmission completed. Physical print confirmation is unavailable.`,
        );
      } else {
        await printLabels(result.labels, result.batch.template, batchId);
        setNotice(
          `Historical batch ${batchId} reopened in the native print dialog.`,
        );
      }
      await loadHistory();
    } catch (err) {
      setError(err);
    } finally {
      printInProgress.current = false;
      setBusy(false);
    }
  };
  const saveTemplate = async () => {
    setTemplateBusy(true);
    setError(null);
    try {
      const result = await api.updateLabelTemplate(template);
      setTemplate(result.template);
      setNotice("Label template saved.");
    } catch (err) {
      setError(err);
    } finally {
      setTemplateBusy(false);
    }
  };
  const clearAll = () => {
    setQueue([]);
    setSelected(new Set());
    setPreview(null);
    setPreviewIndex(0);
    setPdfExport(null);
    setError(null);
    setNotice(null);
  };
  const resetPrintScreen = () => {
    printInProgress.current = false;
    setBusy(false);
    setError(
      new Error(
        "The print screen was reset. Verify the printer before starting another job.",
      ),
    );
  };
  const updateQueuedProduct = async (product) => {
    setQueue((current) =>
      current.map((item) =>
        String(item.productId) === String(product._id)
          ? {
              ...item,
              name: product.name,
              sku: product.sku,
              barcode: product.barcode,
              regularPrice: item.priceOverride
                ? item.regularPrice
                : product.price,
              sellingPrice: item.priceOverride
                ? item.sellingPrice
                : product.specialPrice,
              sourceUpdatedAt: product.updatedAt,
            }
          : item,
      ),
    );
    setEditingProduct(null);
    setNotice("Product data refreshed. Label-only prices were preserved.");
  };
  const refreshProductForEdit = async (item) => {
    try {
      const result = await api.productLabel(item.productId);
      setEditingProduct({
        ...result.item,
        _id: item.productId,
        price: result.item.regularPrice,
        specialPrice: result.item.sellingPrice,
      });
    } catch (err) {
      setError(err);
    }
  };
  const saveLabelPrice = (event) => {
    event.preventDefault();
    const regularPrice = Math.round(Number(editingLabel.regularPrice) * 100);
    const sellingPrice = Math.round(Number(editingLabel.sellingPrice) * 100);
    if (
      !Number.isInteger(regularPrice) ||
      regularPrice < 0 ||
      !Number.isInteger(sellingPrice) ||
      sellingPrice < 0
    )
      return setError(
        new Error("Label prices must be valid non-negative amounts."),
      );
    setQueue((current) =>
      current.map((item) =>
        String(item.productId) === String(editingLabel.productId)
          ? { ...item, regularPrice, sellingPrice, priceOverride: true }
          : item,
      ),
    );
    setEditingLabel(null);
    setNotice("Label-only prices updated. The product record was not changed.");
  };
  const setTemplateValue = (field, value) =>
    setTemplate((current) => ({ ...current, [field]: value }));
  const previewItem = preview?.labels?.[previewIndex];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Inventory desk</p>
          <h1>Label printing</h1>
          <p className="muted">
            Build a 50 × 25 mm label batch from authoritative product records.
          </p>
        </div>
        <button className="back-link" onClick={() => window.history.back()}>
          ← Products
        </button>
      </div>
      {error && <div className="alert error">{error.message}</div>}
      {notice && <div className="alert success">{notice}</div>}
      <div className="label-layout">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Select products</h2>
              <p className="muted">Search by name, SKU, or barcode.</p>
            </div>
            <span className="pill">{catalogue.total} products</span>
          </div>
          <div className="search-row">
            <input
              placeholder="Search products"
              value={query}
              onFocus={() => setAutocompleteOpen(true)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setHighlighted((value) =>
                    Math.min(
                      value + 1,
                      Math.max(0, catalogue.items.length - 1),
                    ),
                  );
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setHighlighted((value) => Math.max(0, value - 1));
                }
                if (event.key === "Enter" && catalogue.items[highlighted]) {
                  event.preventDefault();
                  addSuggestion(catalogue.items[highlighted]);
                }
                if (event.key === "Escape") setAutocompleteOpen(false);
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
                setHighlighted(0);
                setAutocompleteOpen(true);
              }}
            />
            <button
              className="button secondary"
              type="button"
              onClick={togglePage}
            >
              {allOnPage ? "Clear page" : "Select page"}
            </button>
          </div>
          {autocompleteOpen && query.trim() && catalogue.items.length > 0 && (
            <div className="autocomplete-list">
              {catalogue.items.slice(0, 6).map((item, index) => (
                <button
                  type="button"
                  className={index === highlighted ? "highlighted" : ""}
                  key={item._id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => addSuggestion(item)}
                >
                  <strong>{item.name}</strong>
                  <small>
                    {item.sku} · {item.barcode || "Missing barcode"} ·{" "}
                    {formatRupees(item.specialPrice)}
                  </small>
                </button>
              ))}
            </div>
          )}
          {catalogue.items.length ? (
            <div className="label-product-list">
              {catalogue.items.map((item) => (
                <label className="label-product-row" key={item._id}>
                  <input
                    type="checkbox"
                    checked={selected.has(String(item._id))}
                    onChange={() =>
                      setSelected((current) => {
                        const next = new Set(current);
                        next.has(String(item._id))
                          ? next.delete(String(item._id))
                          : next.add(String(item._id));
                        return next;
                      })
                    }
                  />
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.sku} · {item.barcode || "Missing barcode"}
                    </small>
                  </span>
                  <span>
                    <Money value={item.specialPrice} />
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <Empty>No products match the search.</Empty>
          )}
          <div className="pagination">
            <button
              className="button secondary"
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            <span>
              Page {page} of {catalogue.pages || 1}
            </span>
            <button
              className="button secondary"
              type="button"
              disabled={page >= (catalogue.pages || 1)}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
          <div className="button-row">
            <Button
              type="button"
              onClick={addSelected}
              disabled={!selected.size}
            >
              Add selected to queue
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSelected(new Set())}
              disabled={!selected.size}
            >
              Clear selection
            </Button>
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Print queue</h2>
              <p className="muted">
                {queue.length} products · {totalLabels} labels
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setQueue([])}
              disabled={!queue.length}
            >
              Clear queue
            </Button>
          </div>
          <div className="print-summary" aria-live="polite">
            <strong>
              {totalLabels} label{totalLabels === 1 ? "" : "s"} ready
            </strong>
            <span>
              {queue.length} selected product{queue.length === 1 ? "" : "s"} ·
              Set copies below before printing.
            </span>
            {totalLabels >= 50 && (
              <span className="discount-text">
                Large batch: you will be asked to confirm before printing.
              </span>
            )}
          </div>
          {queue.length ? (
            <div className="label-queue">
              {queue.map((item) => (
                <LabelCard
                  key={item.productId}
                  item={item}
                  changed={
                    item.sourceUpdatedAt &&
                    item.sourceUpdatedAt !==
                      catalogue.items.find(
                        (product) =>
                          String(product._id) === String(item.productId),
                      )?.updatedAt
                  }
                  onRemove={remove}
                  onQuantity={updateQuantity}
                  onEdit={setEditingLabel}
                  onEditProduct={refreshProductForEdit}
                  onPrint={(single) => submitPrint([single], "individual")}
                  busy={busy}
                />
              ))}
            </div>
          ) : (
            <Empty>Add products from the catalogue to begin.</Empty>
          )}
          <div className="button-row label-actions">
            <Button
              type="button"
              onClick={getPreview}
              disabled={busy || !queue.length}
            >
              {busy ? "Loading…" : "Preview labels"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => submitPrint()}
              disabled={busy || !queue.length}
            >
              {busy ? "Preparing…" : "Print all labels"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={exportPdf}
              disabled={busy || !queue.length}
            >
              {busy ? "Exporting…" : "Export labels to PDF"}
            </Button>
          </div>
          {pdfExport && (
            <div className="button-row label-actions">
              <Button type="button" onClick={downloadExportedPdf}>
                Download PDF
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={openExportedPdf}
              >
                Open PDF
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={shareExportedPdf}
              >
                Share PDF
              </Button>
            </div>
          )}
        </section>
      </div>
      <section className="panel template-panel">
        <div className="panel-heading">
          <div>
            <h2>Label template</h2>
            <p className="muted">
              Saved per owner and captured in each printing batch.
            </p>
          </div>
          <Button type="button" onClick={saveTemplate} disabled={templateBusy}>
            {templateBusy ? "Saving…" : "Save template"}
          </Button>
        </div>
        <div className="template-grid">
          <label className="field">
            <span>Shop name</span>
            <input
              value={template.shopName}
              onChange={(event) =>
                setTemplateValue("shopName", event.target.value)
              }
            />
          </label>
          <label className="field">
            <span>Alignment</span>
            <select
              value={template.alignment}
              onChange={(event) =>
                setTemplateValue("alignment", event.target.value)
              }
            >
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
            </select>
          </label>
          <label className="field">
            <span>Name font size</span>
            <input
              type="number"
              min="6"
              max="18"
              value={template.nameFontSize}
              onChange={(event) =>
                setTemplateValue("nameFontSize", Number(event.target.value))
              }
            />
          </label>
          <label className="field">
            <span>Price font size</span>
            <input
              type="number"
              min="8"
              max="20"
              value={template.priceFontSize}
              onChange={(event) =>
                setTemplateValue("priceFontSize", Number(event.target.value))
              }
            />
          </label>
          <label className="field">
            <span>Barcode width (mm)</span>
            <input
              type="number"
              min="30"
              max="48"
              value={template.barcodeWidth}
              onChange={(event) =>
                setTemplateValue("barcodeWidth", Number(event.target.value))
              }
            />
          </label>
          <label className="field">
            <span>Barcode height (mm)</span>
            <input
              type="number"
              min="5"
              max="14"
              value={template.barcodeHeight}
              onChange={(event) =>
                setTemplateValue("barcodeHeight", Number(event.target.value))
              }
            />
          </label>
          <label className="field">
            <span>Margin (mm)</span>
            <input
              type="number"
              min="0"
              max="5"
              value={template.margin}
              onChange={(event) =>
                setTemplateValue("margin", Number(event.target.value))
              }
            />
          </label>
          <div className="template-checks">
            <label>
              <input
                type="checkbox"
                checked={template.showSku}
                onChange={(event) =>
                  setTemplateValue("showSku", event.target.checked)
                }
              />{" "}
              Show SKU
            </label>
            <label>
              <input
                type="checkbox"
                checked={template.showRegularPrice}
                onChange={(event) =>
                  setTemplateValue("showRegularPrice", event.target.checked)
                }
              />{" "}
              Show MRP
            </label>
            <label>
              <input
                type="checkbox"
                checked={template.showSellingPrice}
                onChange={(event) =>
                  setTemplateValue("showSellingPrice", event.target.checked)
                }
              />{" "}
              Show selling price
            </label>
          </div>
        </div>
      </section>
      {preview && (
        <section className="panel label-preview-panel">
          <div className="panel-heading">
            <div>
              <h2>Preview</h2>
              <p className="muted">
                Label {previewIndex + 1} of {preview.labels.length} ·{" "}
                {preview.totalLabels} total labels
              </p>
            </div>
            <div className="button-row">
              <button
                className="button secondary"
                type="button"
                onClick={() => setZoom((value) => Math.max(0.7, value - 0.1))}
              >
                −
              </button>
              <button
                className="button secondary"
                type="button"
                onClick={() => setZoom((value) => Math.min(1.5, value + 0.1))}
              >
                +
              </button>
              <Button
                type="button"
                onClick={() => submitPrint()}
                disabled={busy}
              >
                Print preview
              </Button>
            </div>
          </div>
          {previewItem && (
            <div className="preview-stage">
              <button
                className="button secondary"
                type="button"
                disabled={previewIndex === 0}
                onClick={() => setPreviewIndex((value) => value - 1)}
              >
                ←
              </button>
              <PreviewLabel
                item={previewItem}
                zoom={zoom}
                template={template}
              />
              <button
                className="button secondary"
                type="button"
                disabled={previewIndex >= preview.labels.length - 1}
                onClick={() => setPreviewIndex((value) => value + 1)}
              >
                →
              </button>
            </div>
          )}
        </section>
      )}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Printing history</h2>
            <p className="muted">
              Historical batches use their saved product snapshots.
            </p>
          </div>
        </div>
        {history?.items?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Created</th>
                  <th>Products</th>
                  <th>Labels</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.items.map((batch) => (
                  <tr key={batch._id}>
                    <td>
                      <strong>{batch.batchId}</strong>
                      <small>{batch.templateVersion}</small>
                    </td>
                    <td>{new Date(batch.createdAt).toLocaleString()}</td>
                    <td>{batch.items.length}</td>
                    <td>{batch.totalLabels}</td>
                    <td>{batch.status}</td>
                    <td>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => reprint(batch._id)}
                      >
                        Reprint
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No label batches have been generated.</Empty>
        )}
      </section>
      {editingProduct && (
        <ProductEditor
          product={editingProduct}
          onSaved={updateQueuedProduct}
          onCancel={() => setEditingProduct(null)}
        />
      )}
      {editingLabel && (
        <div className="modal-backdrop">
          <section className="panel product-editor">
            <div className="panel-heading">
              <div>
                <h2>Edit label prices</h2>
                <p className="muted">
                  These temporary prices apply only to this label batch.
                </p>
              </div>
              <button
                className="icon-button"
                type="button"
                onClick={() => setEditingLabel(null)}
              >
                ×
              </button>
            </div>
            <form className="form-grid" onSubmit={saveLabelPrice}>
              <label className="field">
                <span>Label MRP price</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={(editingLabel.regularPrice / 100).toFixed(2)}
                  onChange={(event) =>
                    setEditingLabel({
                      ...editingLabel,
                      regularPrice: Math.round(
                        Number(event.target.value) * 100,
                      ),
                    })
                  }
                />
              </label>
              <label className="field">
                <span>Label selling price</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={(editingLabel.sellingPrice / 100).toFixed(2)}
                  onChange={(event) =>
                    setEditingLabel({
                      ...editingLabel,
                      sellingPrice: Math.round(
                        Number(event.target.value) * 100,
                      ),
                    })
                  }
                />
              </label>
              <div className="button-row">
                <Button>Save label prices</Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditingLabel(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
