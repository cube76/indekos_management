import axios from 'axios';

// Access environment variable (Vite uses import.meta.env)
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
});

// Add a request interceptor for global loading state
api.interceptors.request.use(
  (config) => {
    // Trigger loading for non-GET requests (POST, PUT, DELETE)
    if (config.method && config.method.toLowerCase() !== 'get') {
      window.dispatchEvent(new Event('loading:start'));
    }
    return config;
  },
  (error) => {
    window.dispatchEvent(new Event('loading:end'));
    return Promise.reject(error);
  }
);

// Add a response interceptor to handle 401 unauthorized sessions
api.interceptors.response.use(
  (response) => {
    if (response.config.method && response.config.method.toLowerCase() !== 'get') {
      window.dispatchEvent(new Event('loading:end'));
    }
    return response;
  },
  (error) => {
    if (error.config && error.config.method && error.config.method.toLowerCase() !== 'get') {
      window.dispatchEvent(new Event('loading:end'));
    }

    if (error.response && error.response.status === 401) {
      const requestUrl = error.config?.url || '';
      // Don't redirect on expected unauthenticated auth checks
      if (
        requestUrl.includes('/auth/login') ||
        requestUrl.includes('/auth/verify') ||
        requestUrl.includes('/auth/logout')
      ) {
        return Promise.reject(error);
      }

      window.dispatchEvent(new Event('auth:unauthorized'));
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// Helper methods wrapper
const apiService = {
  // Pass through axios methods
  get: (url, config) => api.get(url, config),
  post: (url, data, config) => api.post(url, data, config),
  put: (url, data, config) => api.put(url, data, config),
  patch: (url, data, config) => api.patch(url, data, config),
  delete: (url, config) => api.delete(url, config),

  // Auth
  logout: () => api.post('/auth/logout'),

  // Rooms
  createRoom: (data) => api.post('/rooms', data),
  updateRoom: (id, data) => api.put(`/rooms/${id}`, data),
  updateRoomPrice: (id, price) => api.patch(`/rooms/${id}/price`, { price }),
  deleteRoom: (id) => api.delete(`/rooms/${id}`),
  assignTenant: (id, data) => api.post(`/rooms/${id}/tenant`, data),
  moveOut: (id, data) => api.post(`/rooms/${id}/moveout`, data),

  // Buildings
  getBuildings: () => api.get('/buildings'),
  createBuilding: (formData) => api.post('/buildings', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  updateBuilding: (id, formData) => api.put(`/buildings/${id}`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  deleteBuilding: (id) => api.delete(`/buildings/${id}`),

  // Payments
  getPayments: (params) => api.get('/payments', { params }),
  recordPayment: (id, data) => api.post(`/payments/${id}`, data),

  // Users
  deleteUser: (id) => api.delete(`/auth/users/${id}`),
};

export default apiService;
