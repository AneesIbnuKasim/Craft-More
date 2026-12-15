export const DIAGNOSTIC_WIDTH = 384;
export const DIAGNOSTIC_HEIGHT = 192;

export const createPrinterDiagnosticBitmap = () => {
  const canvas = document.createElement('canvas');
  canvas.width = DIAGNOSTIC_WIDTH;
  canvas.height = DIAGNOSTIC_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas rendering is unavailable on this device.');

  context.fillStyle = '#fff';
  context.fillRect(0, 0, DIAGNOSTIC_WIDTH, DIAGNOSTIC_HEIGHT);
  context.fillStyle = '#000';
  context.fillRect(0, 0, DIAGNOSTIC_WIDTH, 1);
  context.fillRect(0, DIAGNOSTIC_HEIGHT - 1, DIAGNOSTIC_WIDTH, 1);
  context.fillRect(0, 0, 1, DIAGNOSTIC_HEIGHT);
  context.fillRect(DIAGNOSTIC_WIDTH - 1, 0, 1, DIAGNOSTIC_HEIGHT);

  for (const fraction of [0.25, 0.5, 0.75]) {
    const row = Math.round((DIAGNOSTIC_HEIGHT - 1) * fraction);
    context.fillRect(0, row, DIAGNOSTIC_WIDTH, 1);
  }

  return canvas.toDataURL('image/png');
};
