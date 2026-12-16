/** The only place in the client that talks to the network. */

export const API_BASE = '/api';
export const NETWORK_ERROR = 'network';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isFormData) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['X-Team-Token'] = token;
  }

  const authToken = sessionStorage.getItem('auth_token');
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? (isFormData ? body : JSON.stringify(body)) : undefined,
    });
  } catch {
    throw new ApiError(0, NETWORK_ERROR, NETWORK_ERROR);
  }

  if (res.status === 204) {
    return null;
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty */
  }

  if (!res.ok) {
    const detail = Array.isArray(data?.detail) ? data.detail.map((d) => d.msg).join('; ') : null;
    throw new ApiError(res.status, data?.code || 'error', data?.message || detail || res.statusText);
  }

  return data;
}


export async function uploadMedia(file) {
  const fd = new FormData();
  fd.append('file', file);
  const data = await request('/media', { method: 'POST', body: fd });
  return data.path; // "media/xxxx.png"
}
