import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:4000/api",
  headers: { "Content-Type": "application/json" },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("hookrelay_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export const loginUser = (data) => api.post("/auth/login", data);
export const registerUser = (data) => api.post("/auth/register", data);

export const getEndpoints = () => api.get("/endpoints");
export const createEndpoint = (data) => api.post("/endpoints", data);
export const updateEndpoint = (id, data) => api.patch(`/endpoints/${id}`, data);
export const updateEndpointStatus = (id, isActive) =>
  api.patch(`/endpoints/${id}/status`, { isActive });
export const deleteEndpoint = (id) => api.delete(`/endpoints/${id}`);

export const getEvents = () => api.get("/events");
export const sendEvent = (data) => api.post("/events", data);
export const getDeliveries = (status) =>
  api.get("/deliveries", { params: status && status !== "all" ? { status } : {} });

export default api;