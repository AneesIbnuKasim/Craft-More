const applicationFormats = Object.freeze({
  code128: 'code_128',
  ean13: 'ean_13',
  ean8: 'ean_8',
  upca: 'upc_a',
  upce: 'upc_e',
  itf14: 'itf'
});

export const mapBarcodeFormats = (formats = Object.keys(applicationFormats)) => formats
  .map((format) => applicationFormats[format] ?? format)
  .filter((format, index, values) => values.indexOf(format) === index);

export const supportedBarcodeFormats = async (Detector, formats = Object.keys(applicationFormats)) => {
  const requested = mapBarcodeFormats(formats);
  if (typeof Detector?.getSupportedFormats !== 'function') return requested;
  const supported = await Detector.getSupportedFormats();
  return requested.filter((format) => supported.includes(format));
};
