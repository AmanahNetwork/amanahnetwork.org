import axios from 'axios';
import { ensureCsrfToken, getCsrfToken, setCsrfToken } from './utils/csrf';

const getBaseURL = () => {
  if (import.meta.env.DEV) {
    return import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';
  }
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (!envUrl || envUrl.includes('localhost')) {
    return '';
  }
  return envUrl;
};

const api = axios.create({
  baseURL: getBaseURL(),
  withCredentials: true,
});

const MUTATING_METHODS = new Set(['post', 'put', 'patch', 'delete']);

api.interceptors.request.use(async (config) => {
  const method = String(config.method || 'get').toLowerCase();
  if (MUTATING_METHODS.has(method)) {
    const token = getCsrfToken() || (await ensureCsrfToken(getBaseURL()));
    if (token) {
      config.headers = config.headers || {};
      config.headers['X-CSRF-Token'] = token;
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    const headerToken = response.headers?.['x-csrf-token'];
    const bodyToken = response.data?.csrfToken;
    if (headerToken || bodyToken) {
      setCsrfToken(headerToken || bodyToken);
    }
    return response;
  },
  (error) => {
    if (error.response?.status === 428 && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('vault:step-up-required', {
          detail: {
            status: 428,
            url: error.config?.url || '',
            method: error.config?.method || 'get',
            data: error.response?.data || null,
          },
        })
      );
    }
    return Promise.reject(error);
  }
);

export default api;