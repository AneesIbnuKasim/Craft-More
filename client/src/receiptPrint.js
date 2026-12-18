import { Capacitor } from '@capacitor/core';
import { printerService } from './services/printerService.js';

const isAndroid = () => Capacitor.isNativePlatform?.() && Capacitor.getPlatform?.() === 'android';
export const formatReceiptAmount = (paise = 0) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2 }).format(Number(paise) / 100);
export const receiptCustomerFirstName = (name = '') => String(name).trim().split(/\s+/)[0] ?? '';
const RECEIPT_LEFT_MARGIN = ' ';

export const formatReceiptText = (bill) => {
  const customer = bill.customerId ?? {};
  const items = Array.isArray(bill.lineItems) ? bill.lineItems : [];
  const discountLabel = bill.discountMode === 'custom' && bill.customDiscountType === 'fixed'
    ? formatReceiptAmount(bill.customDiscountValue ?? bill.discountAmount)
    : `${bill.discountPercentage}%`;
  const lines = [
    'CRAFT&MORE',
    `Bill: ${bill.billNumber}`,
    `Customer: ${receiptCustomerFirstName(customer.name)}`,
    '------------------------------',
    ...items.map((item) => `${String(item.name).slice(0, 24)}\n  ${item.quantity} x ${formatReceiptAmount(item.unitPrice)} = ${formatReceiptAmount(item.lineTotal)}`),
    '------------------------------',
    `Eligible subtotal       ${formatReceiptAmount(bill.eligibleProductAmount)}`,
    `Savings                  ${formatReceiptAmount(items.reduce((sum, item) => sum + (item.specialSaving ?? 0), 0))}`,
    `Discount (${bill.discountMode ?? 'tier'})       ${discountLabel}`,
    ...(bill.discountAmount ? [`Discount                -${formatReceiptAmount(bill.discountAmount)}`] : []),
    '------------------------------',
    `FINAL PAYABLE            ${formatReceiptAmount(bill.finalPayableAmount)}`,
    ''
  ];
  return lines.map((line) => `${RECEIPT_LEFT_MARGIN}${line}`).join('\n');
};

export const printReceipt = async (bill) => {
  if (isAndroid()) {
    await printerService.printText(formatReceiptText(bill));
    return { location: 'android' };
  }
  if (typeof window === 'undefined' || typeof window.print !== 'function') throw new Error('Printing is not available in this browser.');
  window.print();
  return { location: 'browser' };
};
