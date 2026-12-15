import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { FileOpener } from '@capawesome-team/capacitor-file-opener';

const PAGE_WIDTH = 50 * 72 / 25.4;
const PAGE_HEIGHT = 25 * 72 / 25.4;
const RASTER_WIDTH = 768;
const RASTER_HEIGHT = 384;

const encoder = new TextEncoder();

const concat = (...parts) => {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  parts.forEach((part) => { result.set(part, offset); offset += part.length; });
  return result;
};

const pdfText = (value) => encoder.encode(value);

const compress = async (bytes) => {
  if (typeof CompressionStream === 'undefined') return { bytes, compressed: false };
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return { bytes: new Uint8Array(await new Response(stream).arrayBuffer()), compressed: true };
};

const imageDataToRgb = (context, width, height) => {
  const pixels = context.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let source = 0, target = 0; source < pixels.length; source += 4) {
    rgb[target++] = pixels[source];
    rgb[target++] = pixels[source + 1];
    rgb[target++] = pixels[source + 2];
  }
  return rgb;
};

const dataUrlToRaster = (dataUrl, width = RASTER_WIDTH, height = RASTER_HEIGHT) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Canvas rendering is unavailable on this device.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      resolve({ width, height, rgb: imageDataToRgb(context, width, height) });
    } catch (error) { reject(error); }
  };
  image.onerror = () => reject(new Error('A label could not be rendered for PDF export.'));
  image.src = dataUrl;
});

const objectBytes = (number, body) => concat(pdfText(`${number} 0 obj\n`), body, pdfText('\nendobj\n'));

export const expandLabelCopies = (labels) => labels.flatMap((label) => {
  const copies = Number(label.quantity);
  if (!Number.isInteger(copies) || copies < 1 || copies > 100) throw new Error(`Invalid copy count for ${label.name || 'label'}.`);
  return Array.from({ length: copies }, () => ({ ...label }));
});

export const buildLabelPdf = async (rasters) => {
  if (!rasters.length) throw new Error('Select at least one product before exporting labels.');
  const objects = [];
  const pageRefs = [];
  let nextObject = 4;
  for (const raster of rasters) {
    const imageObject = nextObject++;
    const contentObject = nextObject++;
    const pageObject = nextObject++;
    const compressed = await compress(raster.rgb);
    objects[imageObject] = objectBytes(imageObject, concat(
      pdfText(`<< /Type /XObject /Subtype /Image /Width ${raster.width} /Height ${raster.height} /ColorSpace /DeviceRGB /BitsPerComponent 8${compressed.compressed ? ' /Filter /FlateDecode' : ''} /Length ${compressed.bytes.length} >>\nstream\n`),
      compressed.bytes,
      pdfText('\nendstream'),
    ));
    const content = pdfText(`q\n${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm\n/Im${imageObject} Do\nQ\n`);
    objects[contentObject] = objectBytes(contentObject, concat(pdfText(`<< /Length ${content.length} >>\nstream\n`), content, pdfText('endstream')));
    objects[pageObject] = objectBytes(pageObject, pdfText(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(6)} ${PAGE_HEIGHT.toFixed(6)}] /Resources << /XObject << /Im${imageObject} ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>`));
    pageRefs.push(`${pageObject} 0 R`);
  }
  objects[1] = objectBytes(1, pdfText('<< /Type /Catalog /Pages 2 0 R >>'));
  objects[2] = objectBytes(2, pdfText(`<< /Type /Pages /Count ${pageRefs.length} /Kids [${pageRefs.join(' ')}] >>`));
  objects[3] = objectBytes(3, pdfText('<< /Producer (Craft & More) >>'));

  const header = pdfText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const chunks = [header];
  const offsets = new Array(objects.length).fill(0);
  let offset = header.length;
  for (let index = 1; index < objects.length; index += 1) {
    offsets[index] = offset;
    chunks.push(objects[index]);
    offset += objects[index].length;
  }
  const xrefOffset = offset;
  chunks.push(pdfText(`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map((value) => `${String(value).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));
  return new Blob([concat(...chunks)], { type: 'application/pdf' });
};

export const createLabelPdf = async (labels, template, renderLabel) => {
  const expanded = expandLabelCopies(labels);
  const rasters = [];
  for (const label of expanded) {
    if (!String(label.barcode || '').trim()) throw new Error(`Barcode is missing for ${label.name || 'a selected product'}.`);
    const dataUrl = await renderLabel(label, template, RASTER_WIDTH, RASTER_HEIGHT);
    rasters.push(await dataUrlToRaster(dataUrl));
  }
  return buildLabelPdf(rasters);
};

const isAndroid = () => Capacitor.isNativePlatform?.() && Capacitor.getPlatform?.() === 'android';

const blobToBase64 = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
};

const writeCachePdf = async (blob, filename) => {
  const path = `pdf/${filename}`;
  await Filesystem.writeFile({ path, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
  return (await Filesystem.getUri({ path, directory: Directory.Cache })).uri;
};

const requestAndroidStoragePermission = async () => {
  const permission = await Filesystem.checkPermissions();
  if (permission.publicStorage !== 'granted') await Filesystem.requestPermissions();
};

export const isShareCancellation = (error) => /cancel/i.test(String(error?.message ?? error?.code ?? error ?? ''));

export const downloadPdf = async (blob, filename) => {
  if (isAndroid()) {
    await requestAndroidStoragePermission();
    const data = await blobToBase64(blob);
    try {
      await Filesystem.writeFile({ path: `Download/${filename}`, data, directory: Directory.ExternalStorage, recursive: true });
      return { filename, location: 'Downloads' };
    } catch (error) {
      await Filesystem.writeFile({ path: filename, data, directory: Directory.Documents, recursive: true });
      return { filename, location: 'Documents', fallback: true, cause: error };
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, location: 'browser' };
};

export const openPdf = async (blob, filename) => {
  if (isAndroid()) {
    const path = await writeCachePdf(blob, filename);
    await FileOpener.openFile({ path, mimeType: 'application/pdf' });
    return { filename, location: 'android' };
  }
  const windowRef = window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer');
  if (!windowRef) throw new Error('The PDF could not be opened. Check your browser pop-up settings.');
  return { filename, location: 'browser' };
};

export const sharePdf = async (blob, filename) => {
  if (isAndroid()) {
    const path = await writeCachePdf(blob, filename);
    await Share.share({ title: filename, files: [path], dialogTitle: 'Share PDF' });
    return { filename, location: 'android' };
  }
  if (!navigator.share) throw new Error('Sharing is not available on this device. Download the PDF instead.');
  const file = new File([blob], filename, { type: 'application/pdf' });
  if (navigator.canShare && !navigator.canShare({ files: [file] })) throw new Error('PDF sharing is not available on this device. Download the PDF instead.');
  await navigator.share({ title: 'Craft & More labels', files: [file] });
  return { filename, location: 'browser' };
};
