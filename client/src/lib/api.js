const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const isNativeApp = Boolean(globalThis.Capacitor?.isNativePlatform?.());
const browserApiBaseUrl = typeof window === 'undefined'
  ? undefined
  : `${window.location.protocol}//${window.location.hostname}:4000/api`;
const API_BASE_URL = (configuredApiBaseUrl ?? (isNativeApp ? undefined : browserApiBaseUrl))?.replace(/\/+$/, '');
const diagnosticsEnabled = import.meta.env.DEV || import.meta.env.VITE_API_DIAGNOSTICS === 'true';

const logDiagnostic = (message, details = {}) => {
  if (diagnosticsEnabled) console.info(`[Craft More] ${message}`, details);
};

logDiagnostic('API configuration', {
  isCapacitor: isNativeApp,
  origin: typeof window === 'undefined' ? undefined : window.location.origin,
  apiBaseUrl: API_BASE_URL ?? '(not configured)'
});

let csrfToken;

const request = async (path, options = {}) => {
  if (!API_BASE_URL) {
    throw new Error('API URL is not configured for this Android build. Set VITE_API_BASE_URL to the backend URL and rebuild.');
  }
  const { headers: requestHeaders, ...requestOptions } = options;
  const url = `${API_BASE_URL}${path}`;
  logDiagnostic('API request started', { method: requestOptions.method ?? 'GET', endpoint: path });
  let response;
  try {
    response = await fetch(url, {
      ...requestOptions,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(requestHeaders ?? {}) }
    });
  } catch (error) {
    if (diagnosticsEnabled) console.warn('[Craft More] API network failure:', { endpoint: path, name: error.name, message: error.message, online: navigator.onLine });
    throw error;
  }
  logDiagnostic('API response received', { endpoint: path, status: response.status, ok: response.ok });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error?.message ?? 'Something went wrong');
    error.status = response.status; error.code = data?.error?.code;
    throw error;
  }
  return data;
};

const withCsrf = async () => {
  if (!csrfToken) {
    try {
      csrfToken = (await request('/auth/csrf')).csrfToken;
      logDiagnostic('CSRF request succeeded');
    } catch (error) {
      if (diagnosticsEnabled) console.warn('[Craft More] CSRF request failed:', { status: error.status, code: error.code, message: error.message });
      throw error;
    }
  }
  return csrfToken;
};

export const api = {
  me: () => request('/auth/me'),
  login: async (body) => {
    try {
      const result = await request('/auth/login', { method: 'POST', body: JSON.stringify(body) });
      csrfToken = undefined;
      logDiagnostic('Login response succeeded');
      return result;
    } catch (error) {
      if (diagnosticsEnabled) console.warn('[Craft More] Login request failed:', { status: error.status, code: error.code, message: error.message });
      throw error;
    }
  },
  logout: async () => { const token = await withCsrf(); const result = await request('/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': token } }); csrfToken = undefined; return result; },
  customers: (query = '') => request(`/customers${query}`),
  customer: (id) => request(`/customers/${id}`),
  customerPurchases: (id, query = '') => request(`/customers/${id}/purchases${query}`),
  createCustomer: async (body) => request('/customers', { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  updateCustomer: async (id, body) => request(`/customers/${id}`, { method: 'PUT', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  bills: (query = '') => request(`/bills${query}`),
  bill: (id) => request(`/bills/${id}`),
  createBill: async (body, idempotencyKey) => request('/bills', { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf(), 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(body) }),
  correctBill: async (id, body) => request(`/bills/${id}`, { method: 'PUT', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  cancelBill: async (id, reason) => request(`/bills/${id}/cancel`, { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify({ reason }) }),
  products: (query = '') => request(`/products${query}`),
  productByBarcode: (barcode) => request(`/products/barcode/${encodeURIComponent(barcode)}`),
  createProduct: async (body) => request('/products', { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  updateProduct: async (id, body) => request(`/products/${id}`, { method: 'PUT', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  adjustStock: async (id, body) => request(`/products/${id}/stock`, { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  productLabel: (id) => request(`/products/${id}/label`),
  previewLabels: async (items, template) => request('/products/labels/preview', { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify({ items, template }) }),
  createLabelBatch: async (items, template) => request('/products/labels', { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify({ items, template }) }),
  labelBatches: (query = '') => request(`/products/labels/history${query}`),
  labelBatch: (id) => request(`/products/labels/history/${id}`),
  markLabelBatchSubmitted: async (id) => request(`/products/labels/history/${id}/submitted`, { method: 'POST', headers: { 'X-CSRF-Token': await withCsrf() } }),
  labelTemplate: () => request('/auth/label-template'),
  updateLabelTemplate: async (body) => request('/auth/label-template', { method: 'PUT', headers: { 'X-CSRF-Token': await withCsrf() }, body: JSON.stringify(body) }),
  dashboard: () => request('/dashboard/summary'),
  monthlySales: (period) => request(`/reports/monthly-sales?period=${encodeURIComponent(period)}`),
  customerReport: (period) => request(`/reports/customers?period=${encodeURIComponent(period)}`),
  discountReport: (period) => request(`/reports/discounts?period=${encodeURIComponent(period)}`)
};
