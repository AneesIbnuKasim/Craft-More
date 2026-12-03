import { registerPlugin } from '@capacitor/core';

const PSF20Printer = registerPlugin('PSF20Printer');

const nativePlatform = () => Boolean(globalThis.Capacitor?.isNativePlatform?.());

const ensureNative = () => {
  if (!nativePlatform()) {
    throw new Error('Bluetooth printing is available in the Android app only.');
  }
};

export const printerService = {
  isNative: nativePlatform,

  async getPairedDevices() {
    ensureNative();
    return PSF20Printer.getPairedDevices();
  },

  async connect(address) {
    ensureNative();
    return PSF20Printer.connect({ address });
  },

  async disconnect() {
    ensureNative();
    return PSF20Printer.disconnect();
  },

  async isConnected() {
    ensureNative();
    return PSF20Printer.isConnected();
  },

  async getConnectionStatus() {
    ensureNative();
    return PSF20Printer.getConnectionStatus();
  },

  async printText(text) {
    ensureNative();
    return PSF20Printer.printText({ text });
  },

  async printImage(image, copies = 1, metadata = {}) {
    ensureNative();
    return PSF20Printer.printImage({ image, copies, ...metadata });
  },
};

