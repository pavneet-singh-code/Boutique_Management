import { clearResourceCache } from "./useResource";
import { shrinkImage } from "./photos";
// All calls to the FastAPI backend go through here.
// Errors thrown use translation keys ("error.network", "error.session")
// when we know the cause, so the UI can show them in Hindi or English.

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000/api/v1";

const TOKEN_KEY = "fab_art_token";
const ME_KEY = "fab_art_me";

// Logins are kept on the device (30 days), so nobody has to log in every
// time they open the app. "Log out everywhere" cancels them on the server.
export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function logout() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ME_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
  setMe(null);
  invalidateOrders();
  clearResourceCache();
}

/* ---------------- The logged-in employee ---------------- */

const meListeners = new Set();
let meCache;

function readStoredMe() {
  try {
    return JSON.parse(localStorage.getItem(ME_KEY) || "null");
  } catch {
    return null;
  }
}

/** The logged-in employee ({ id, name, role, color, … }) or null. */
export function getMe() {
  if (meCache === undefined) meCache = typeof window === "undefined" ? null : readStoredMe();
  return meCache;
}

function setMe(employee) {
  meCache = employee;
  try {
    if (employee) localStorage.setItem(ME_KEY, JSON.stringify(employee));
  } catch {
    // ignore
  }
  for (const listener of meListeners) listener();
}

export function subscribeMe(listener) {
  meListeners.add(listener);
  return () => meListeners.delete(listener);
}

function sessionExpired() {
  logout();
  if (
    typeof window !== "undefined" &&
    !window.location.pathname.startsWith("/login")
  ) {
    window.location.href = "/login?expired=1";
  }
  return new Error("error.session");
}

function detailMessage(data, status) {
  if (typeof data?.detail === "string") return data.detail;
  if (typeof data?.detail?.message === "string") return data.detail.message;
  if (Array.isArray(data?.detail)) {
    return data.detail.map((item) => item.msg || "Invalid value").join(", ");
  }
  return status >= 500 ? "error.generic" : `Request failed (${status})`;
}

// The free server sleeps when nobody uses it and takes up to a minute to
// wake. Meanwhile the phone may report "no connection" (or the server 502 /
// 503), so reading data and logging in keep trying for about a minute.
const WAKE_WAITS = [2000, 3000, 5000, 8000, 12000, 15000, 15000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPatiently(url, options, retry) {
  for (let attempt = 0; ; attempt++) {
    let response = null;
    try {
      response = await fetch(url, options);
    } catch {
      // no answer at all
    }
    const waking = !response || [502, 503, 504].includes(response.status);
    if (!waking || !retry || attempt >= WAKE_WAITS.length) {
      if (!response) throw new Error("error.network");
      return response;
    }
    await sleep(WAKE_WAITS[attempt]);
  }
}

// Logins last 30 days; while someone uses the app it is renewed (at most
// once a day), so only a phone unused for 30 days has to log in again.
let renewedAt = 0;
function renewLogin() {
  if (Date.now() - renewedAt < 24 * 3600 * 1000) return;
  renewedAt = Date.now();
  try {
    const payload = JSON.parse(atob(getToken().split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (payload.exp * 1000 - Date.now() > 29 * 24 * 3600 * 1000) return; // issued today
  } catch {
    return;
  }
  request("/auth/refresh", { method: "POST" })
    .then((data) => data?.access_token && getToken() && setToken(data.access_token))
    .catch(() => {});
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = {};

  if (auth) {
    const token = getToken();
    if (!token) throw sessionExpired();
    headers.Authorization = `Bearer ${token}`;
  }

  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const retry = method === "GET" || path === "/auth/login";
  const response = await fetchPatiently(
    `${API_URL}${path}`,
    { method, headers, body: payload, cache: "no-store" },
    retry
  );

  if (auth && response.status === 401) throw sessionExpired();
  if (auth && response.ok && path !== "/auth/refresh") renewLogin();

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text };
    }
  }

  if (!response.ok) {
    const error = new Error(detailMessage(data, response.status));
    error.status = response.status;
    // e.g. { code: "duplicate_order_numbers", numbers: ["261023"] }
    error.code = data?.detail?.code;
    error.numbers = data?.detail?.numbers ?? [];
    error.minutes = data?.detail?.minutes;
    throw error;
  }

  return data;
}

async function requestFile(path) {
  const token = getToken();
  if (!token) throw sessionExpired();
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    throw new Error("error.network");
  }
  if (response.status === 401) throw sessionExpired();
  if (!response.ok) throw new Error("error.generic");
  const disposition = response.headers.get("content-disposition") || "";
  const fallback = `boutique-backup-${new Date().toISOString().slice(0, 10)}.db`;
  const name = disposition.match(/filename="?([^";]+)"?/)?.[1] || fallback;
  return { blob: await response.blob(), name };
}

/* ---------------- Auth ---------------- */

/** Log in with { phone, pin } or with the owner { password }. */
export async function login(credentials) {
  const data = await request("/auth/login", {
    method: "POST",
    body: typeof credentials === "string" ? { password: credentials } : credentials,
    auth: false,
  });
  setToken(data.access_token);
  setMe(data.employee);
  invalidateOrders();
  return data;
}

/** Refreshes who is logged in (role or name may have changed). */
export async function refreshMe() {
  const me = await request("/auth/me");
  setMe(me);
  return me;
}

export async function updateMyProfile(data) {
  const me = await request("/auth/me", { method: "PATCH", body: data });
  setMe(me);
  return me;
}

export const changeMyPin = (newPin, currentPin) =>
  request("/auth/me/pin", {
    method: "POST",
    body: { new_pin: newPin, current_pin: currentPin || null },
  });

export async function logoutEverywhere() {
  await request("/auth/logout-everywhere", { method: "POST" });
  logout();
}

/* ---------------- Team & activity ---------------- */

export const getEmployees = () => request("/employees");
export const getEmployeeDirectory = () => request("/employees/directory");
export const addEmployee = (data) => request("/employees", { method: "POST", body: data });
export const updateEmployee = (id, data) =>
  request(`/employees/${id}`, { method: "PATCH", body: data });
export const resetEmployeePin = (id, pin) =>
  request(`/employees/${id}/reset-pin`, { method: "POST", body: { pin } });

export function getActivity({ entity, entityId, actorId, beforeId, limit = 50 } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (entity) params.set("entity", entity);
  if (entityId != null) params.set("entity_id", String(entityId));
  if (actorId) params.set("actor_id", String(actorId));
  if (beforeId) params.set("before_id", String(beforeId));
  return request(`/activity?${params.toString()}`);
}

/* ---------------- Orders (with a small in-memory cache) ---------------- */

let ordersCache = null; // { data, time }
let ordersPromise = null;
const listeners = new Set();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribeOrders(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCachedOrders() {
  return ordersCache?.data ?? null;
}

export function invalidateOrders() {
  ordersCache = null;
}

export async function getOrders({ force = false } = {}) {
  if (!force && ordersCache && Date.now() - ordersCache.time < 30_000) {
    return ordersCache.data;
  }
  if (!ordersPromise) {
    ordersPromise = request("/orders")
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        ordersCache = { data: list, time: Date.now() };
        notify();
        return list;
      })
      .finally(() => {
        ordersPromise = null;
      });
  }
  return ordersPromise;
}

function updateCache(mutator) {
  if (!ordersCache) return;
  ordersCache = { data: mutator(ordersCache.data), time: ordersCache.time };
  notify();
}

export async function getOrder(id) {
  return request(`/orders/${id}`);
}

export async function updateOrder(id, orderData) {
  const updated = await request(`/orders/${id}`, {
    method: "PATCH",
    body: orderData,
  });
  updateCache((list) => list.map((o) => (o.id === updated.id ? updated : o)));
  customersCache = null;
  return updated;
}

export async function deleteOrder(id) {
  await request(`/orders/${id}`, { method: "DELETE" });
  updateCache((list) => list.filter((o) => String(o.id) !== String(id)));
}

/* ---------------- Photos on orders (stored on Cloudinary) ---------------- */

function setOrderPhotos(orderId, change) {
  updateCache((list) =>
    list.map((o) => (o.id === orderId ? { ...o, photos: change(o.photos || []) } : o))
  );
  customersCache = null;
}

/**
 * Shrinks the picture on the phone, uploads it straight to Cloudinary
 * (with a one-time permission from our server), then saves it on the order.
 */
// Cloudinary's free plan takes pictures up to 10 MB.
const MAX_ORIGINAL_BYTES = 10 * 1024 * 1024;

/** Tries a step again after a short pause (phones often drop a request). */
async function withRetry(step, tries = 2) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step();
    } catch (err) {
      // Network trouble or a server waking up (5xx) — not a refusal such as "too many photos".
      const retryable = !err?.code && (!err?.status || err.status >= 500);
      if (attempt >= tries || !retryable) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
}

/** Shrinks the photo; if this browser can't open it (e.g. some HEIC photos), sends the original. */
async function preparePhoto(file) {
  try {
    return await shrinkImage(file);
  } catch {
    if (file.size > MAX_ORIGINAL_BYTES) throw new Error("error.photoTooBig");
    return { blob: file, width: null, height: null, original: true };
  }
}

/**
 * Shrinks the picture on the phone, uploads it straight to Cloudinary
 * (with a one-time permission from our server), then saves it on the order.
 */
export async function uploadOrderPhoto(orderId, file, { kind, note } = {}) {
  const { blob, width, height, original } = await preparePhoto(file);
  const sign = await withRetry(() => request(`/orders/${orderId}/photos/upload-signature`, { method: "POST" }));

  const form = new FormData();
  form.append("file", blob, original ? file.name || "photo" : "photo.jpg");
  form.append("api_key", sign.api_key);
  form.append("timestamp", String(sign.timestamp));
  form.append("public_id", sign.public_id);
  form.append("signature", sign.signature);

  let uploaded;
  try {
    uploaded = await withRetry(async () => {
      let response;
      try {
        response = await fetch(sign.upload_url, { method: "POST", body: form });
      } catch {
        throw new Error("error.photoUpload"); // offline / connection dropped: retry
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const refused = new Error(body?.error?.message || "error.photoUpload");
        refused.status = response.status; // Cloudinary said no: don't retry
        throw refused;
      }
      return body;
    });
  } catch (err) {
    console.warn("Photo upload to Cloudinary failed:", err?.message);
    if (/too large|file size/i.test(err?.message || "")) throw new Error("error.photoTooBig");
    if (/invalid image|unsupported/i.test(err?.message || "")) throw new Error("error.photoRead");
    throw new Error("error.photoUpload");
  }

  const photo = await withRetry(() =>
    request(`/orders/${orderId}/photos`, {
      method: "POST",
      body: {
        public_id: uploaded.public_id,
        version: uploaded.version,
        signature: uploaded.signature,
        width: uploaded.width ?? width,
        height: uploaded.height ?? height,
        bytes: uploaded.bytes ?? blob.size,
        kind: kind || "fabric",
        note: note || null,
      },
    })
  );
  setOrderPhotos(orderId, (photos) =>
    photos.some((p) => p.id === photo.id) ? photos : [...photos, photo]
  );
  return photo;
}

export async function updatePhoto(photo, data) {
  const updated = await request(`/photos/${photo.id}`, { method: "PATCH", body: data });
  setOrderPhotos(photo.order_id, (photos) => photos.map((p) => (p.id === updated.id ? updated : p)));
  return updated;
}

export async function deletePhoto(photo) {
  await request(`/photos/${photo.id}`, { method: "DELETE" });
  setOrderPhotos(photo.order_id, (photos) => photos.filter((p) => p.id !== photo.id));
}

export async function saveOrders(orders) {
  const saved = await request("/orders/bulk-save", {
    method: "POST",
    body: orders,
  });
  updateCache((list) => [...list, ...saved]);
  customersCache = null; // saving orders can create customers
  return saved;
}

export async function analyzeOrderPdf(file) {
  const formData = new FormData();
  formData.append("file", file);
  return request("/analyze-order-pdf", { method: "POST", body: formData });
}

/** Problems that block unique order numbers (duplicates, missing numbers…). */
export async function getDataCheck() {
  return request("/orders/data-check");
}

/** Path for an order: its order number when that's unambiguous, else its id. */
export function orderPath(order) {
  const number = order?.order_number;
  if (!number) return `/orders/${order.id}`;
  const list = getCachedOrders() || [];
  const shared = list.filter((item) => item.order_number === number).length > 1;
  return shared
    ? `/orders/${encodeURIComponent(number)}?id=${order.id}`
    : `/orders/${encodeURIComponent(number)}`;
}

/** Edit page path for an order. */
export function orderEditPath(order) {
  const [path, query] = orderPath(order).split("?");
  return query ? `${path}/edit?${query}` : `${path}/edit`;
}

/** Finds the order for a /orders/<key> URL (order number first, then id). */
export function findOrder(orders, key, idParam) {
  if (idParam) return orders.find((o) => String(o.id) === String(idParam));
  const decoded = decodeURIComponent(String(key));
  return (
    orders.find((o) => o.order_number === decoded) ||
    orders.find((o) => String(o.id) === decoded)
  );
}

/* ---------------- Customers ---------------- */

// Customer and bill changes also change orders (customer links, payment
// state), so the orders list is refreshed after each of them.
async function thenRefreshOrders(promise) {
  const result = await promise;
  customersCache = null;
  getOrders({ force: true }).catch(() => {});
  return result;
}

let customersCache = null; // { data, time }

/** All customers with order totals. Cached for 30 seconds. */
export async function getCustomers({ force = false } = {}) {
  if (!force && customersCache && Date.now() - customersCache.time < 30_000) {
    return customersCache.data;
  }
  const data = await request("/customers");
  customersCache = { data, time: Date.now() };
  return data;
}

export function forgetCustomers() {
  customersCache = null;
}
export const getCustomer = (id) => request(`/customers/${id}`);
export const createCustomer = (data) =>
  thenRefreshOrders(request("/customers", { method: "POST", body: data }));
export const updateCustomer = (id, data) =>
  thenRefreshOrders(request(`/customers/${id}`, { method: "PATCH", body: data }));
export const mergeCustomers = (keepId, otherId) =>
  thenRefreshOrders(
    request(`/customers/${keepId}/merge`, { method: "POST", body: { other_id: otherId } })
  );
export const deleteCustomer = (id) => request(`/customers/${id}`, { method: "DELETE" });

/* ---------------- Bills ---------------- */

export function getBills({ customerId, status } = {}) {
  const params = new URLSearchParams();
  if (customerId) params.set("customer_id", customerId);
  if (status) params.set("status", status);
  const query = params.toString();
  return request(`/bills${query ? `?${query}` : ""}`);
}
export const getBill = (id) => request(`/bills/${id}`);
export const createBill = (data) =>
  thenRefreshOrders(request("/bills", { method: "POST", body: data }));
export const updateBill = (id, data) =>
  thenRefreshOrders(request(`/bills/${id}`, { method: "PATCH", body: data }));
export const markBillSent = (id) =>
  thenRefreshOrders(request(`/bills/${id}/sent`, { method: "POST" }));
export const markBillPaid = (id, paidOn) =>
  thenRefreshOrders(
    request(`/bills/${id}/paid`, { method: "POST", body: { paid_on: paidOn || null } })
  );
/** Owner: several unpaid bills of one customer become one new bill. */
export const combineBills = (billIds) =>
  thenRefreshOrders(request("/bills/combine", { method: "POST", body: { bill_ids: billIds } }));
export const markBillUnpaid = (id) =>
  thenRefreshOrders(request(`/bills/${id}/unpaid`, { method: "POST" }));
export const deleteBill = (id) =>
  thenRefreshOrders(request(`/bills/${id}`, { method: "DELETE" }));

/* ---------------- Boutique settings (name, UPI ID for bills…) ---------------- */

export const getAppSettings = () => request("/settings");
export const saveAppSettings = (data) => request("/settings", { method: "PUT", body: data });

/* ---------------- Salaries (owner only), for profit in the reports ---------------- */
export const getSalaries = (month) => request(`/salaries/${month}`);
export const saveSalaries = (month, entries) =>
  request(`/salaries/${month}`, { method: "PUT", body: { entries } });
export const getSalaryYear = (year) => request(`/salaries?year=${year}`);

/* ---------------- Advances (for one or several suits) ---------------- */

// An advance changes several suits at once, so wait for the fresh orders list.
async function thenReloadOrders(promise) {
  const result = await promise;
  customersCache = null;
  await getOrders({ force: true }).catch(() => {});
  return result;
}
export const addAdvance = (data) => thenReloadOrders(request("/advances", { method: "POST", body: data }));
export const updateAdvance = (id, data) =>
  thenReloadOrders(request(`/advances/${id}`, { method: "PATCH", body: data }));
export const deleteAdvance = (id) => thenReloadOrders(request(`/advances/${id}`, { method: "DELETE" }));

/* ---------------- Dress parts and measurements ---------------- */

/** Every part (suit, salwar…) with its measurements; the same for everyone. */
export const getParts = () => request("/parts");
/** Owner: their own parts, and extra measurements for any part. */
export const saveParts = (data) => request("/parts", { method: "PUT", body: data });
/** A customer's measurement sets, newest first. */
export const getCustomerMeasurements = (customerId) => request(`/customers/${customerId}/measurements`);
export const deleteMeasurements = (id) => request(`/measurements/${id}`, { method: "DELETE" });

/** Owner: how much of the free database / photo plans is used. */
export const getStorageUsed = () => request("/admin/storage");

/* ---------------- Work: tasks and order stages ---------------- */

export const getMyTasks = () => request("/tasks/mine");
export const getWorkload = () => request("/work/workload");
export const assignTask = (orderId, data) =>
  thenRefreshOrders(request(`/orders/${orderId}/tasks`, { method: "POST", body: data }));
export const updateTask = (taskId, data) =>
  thenRefreshOrders(request(`/tasks/${taskId}`, { method: "PATCH", body: data }));
export const removeTask = (taskId) =>
  thenRefreshOrders(request(`/tasks/${taskId}`, { method: "DELETE" }));
/** Adds several steps at once, in order: [{ task, employee_id?, due_date?, note? }]. */
export const addPlan = (orderId, steps) =>
  thenRefreshOrders(request(`/orders/${orderId}/plan`, { method: "POST", body: { steps } }));
export const reorderSteps = (orderId, taskIds) =>
  thenRefreshOrders(
    request(`/orders/${orderId}/tasks/order`, { method: "POST", body: { task_ids: taskIds } })
  );
/** Old orders: "were these delivered?" */
export const confirmDelivery = (orderIds, delivered) =>
  thenRefreshOrders(
    request("/orders/confirm-status", { method: "POST", body: { order_ids: orderIds, delivered } })
  );

/* ---------------- Social media content plan ---------------- */

export const getContent = () => request("/content");
export const getReadyToShoot = () => request("/content/ready-to-shoot");
export const getContentStats = () => request("/content/stats");
export const createContent = (data) =>
  thenRefreshOrders(request("/content", { method: "POST", body: data }));
export const updateContent = (id, data) =>
  thenRefreshOrders(request(`/content/${id}`, { method: "PATCH", body: data }));
export const deleteContent = (id) =>
  thenRefreshOrders(request(`/content/${id}`, { method: "DELETE" }));

/* ---------------- Backups ---------------- */

/** Downloads a full copy of the database to this device. */
export async function downloadBackup() {
  const { blob, name } = await requestFile("/admin/backup");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

/* ---------------- Misc ---------------- */

export async function pingServer() {
  const root = API_URL.replace(/\/api\/v1\/?$/, "");
  try {
    const response = await fetch(`${root}/`, { cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}
