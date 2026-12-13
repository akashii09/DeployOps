import axios from 'axios';
import {
  AUTH_SESSION_EXPIRED_EVENT,
  TOKEN_STORAGE_KEY,
} from '../utils/constants';

const DEFAULT_API_BASE_URL = 'http://localhost:5001/api';
const REQUEST_TIMEOUT_MS = 15000;

function resolveBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === 'string' && configured.trim()) {
    return configured.trim().replace(/\/+$/, '');
  }
  return DEFAULT_API_BASE_URL;
}

export function getStoredToken() {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    }
  } catch {
    // Ignore storage quota/availability failures safely.
  }
}

export function clearStoredToken() {
  try {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage availability failures safely.
  }
}

function isLoginRequest(config) {
  const method = String(config?.method || 'get').toLowerCase();
  const rawUrl = String(config?.url || '');
  const path = rawUrl.split('?')[0].replace(/\/+$/, '');
  return method === 'post' && (path === '/auth/login' || path.endsWith('/api/auth/login'));
}

const axiosClient = axios.create({
  baseURL: resolveBaseUrl(),
  timeout: REQUEST_TIMEOUT_MS,
  headers: {
    'Content-Type': 'application/json',
  },
});

axiosClient.interceptors.request.use(
  (config) => {
    const token = getStoredToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

axiosClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;

    // Never redirect/clear session on invalid login credentials; let LoginPage show the error.
    // Never clear session on 403 so callers can render access-denied or restricted states.
    if (status === 401 && !isLoginRequest(error?.config)) {
      const hadToken = Boolean(getStoredToken());
      clearStoredToken();

      // Dispatch only once when a stored token is cleared so concurrent 401s remain idempotent.
      if (hadToken) {
        window.dispatchEvent(new CustomEvent(AUTH_SESSION_EXPIRED_EVENT));
      }
    }

    return Promise.reject(error);
  }
);

export default axiosClient;
