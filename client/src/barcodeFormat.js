const digitsOnly = (value) => /^\d+$/.test(value);

const hasValidChecksum = (value) => {
  const digits = value.split('').map(Number);
  const checksum = digits.pop();
  const sum = digits.reduce((total, digit, index) => {
    const fromRight = digits.length - index;
    return total + digit * (fromRight % 2 === 1 ? 3 : 1);
  }, 0);
  return (10 - (sum % 10)) % 10 === checksum;
};

const isValidUpcE = (value) => {
  if (/^\d{6}$/.test(value)) return true;
  if (!/^[01]\d{7}$/.test(value)) return false;
  const middle = value.slice(1, 7);
  const last = Number(middle[5]);
  const expansions = [
    'XX00000XXX', 'XX10000XXX', 'XX20000XXX', 'XXX00000XX', 'XXXX00000X',
    'XXXXX00005', 'XXXXX00006', 'XXXXX00007', 'XXXXX00008', 'XXXXX00009',
  ];
  let expanded = '';
  let digitIndex = 0;
  for (const character of expansions[last]) expanded += character === 'X' ? middle[digitIndex++] : character;
  const upcAWithoutChecksum = `${value[0]}${expanded}`;
  return hasValidChecksum(`${upcAWithoutChecksum}${value[7]}`);
};

export function detectBarcodeFormat(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!value || value.length > 80 || /[^\x20-\x7E]/.test(value)) throw new Error('Unsupported barcode');

  if (digitsOnly(value)) {
    if (value.length === 6 || (value.length === 8 && isValidUpcE(value))) return 'UPCE';
    if (value.length === 13 && hasValidChecksum(value)) return 'EAN13';
    if (value.length === 8 && hasValidChecksum(value)) return 'EAN8';
    if (value.length === 12 && hasValidChecksum(value)) return 'UPC';
    if (value.length === 14 && hasValidChecksum(value)) return 'ITF14';
  }

  return 'CODE128';
}

export const barcodeOptions = (value, height) => ({
  format: detectBarcodeFormat(value),
  displayValue: false,
  height: height * 3,
  width: 1,
  margin: 4,
});
