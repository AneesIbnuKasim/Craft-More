export const discountPercentageForEligiblePaise = (eligiblePaise) => {
  if (!Number.isInteger(eligiblePaise) || eligiblePaise < 0) throw new Error('Eligible amount must be a non-negative integer number of paise');
  if (eligiblePaise >= 400000) return 12;
  if (eligiblePaise >= 250000) return 10;
  if (eligiblePaise >= 150000) return 8;
  return 0;
};

export const calculateBillAmounts = ({ eligibleProductAmount, excludedProductAmount, manualAmount = 0, discountPercentage, fixedDiscountAmount }) => {
  if (![eligibleProductAmount, excludedProductAmount, manualAmount].every((value) => Number.isInteger(value) && value >= 0)) throw new Error('Amounts must be non-negative integer paise values');
  if (!Number.isFinite(discountPercentage) || discountPercentage < 0 || discountPercentage > 100) throw new Error('Invalid discount percentage');
  if (fixedDiscountAmount !== undefined && (!Number.isInteger(fixedDiscountAmount) || fixedDiscountAmount < 0 || fixedDiscountAmount > eligibleProductAmount)) throw new Error('Invalid fixed discount amount');
  const grossTotal = eligibleProductAmount + excludedProductAmount;
  const discountAmount = fixedDiscountAmount ?? Math.round(eligibleProductAmount * discountPercentage / 100);
  return { grossTotal, discountAmount, finalPayableAmount: grossTotal - discountAmount };
};
