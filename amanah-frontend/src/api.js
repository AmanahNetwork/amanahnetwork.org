import axios from 'axios';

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

api.interceptors.response.use(
  (response) => response,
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