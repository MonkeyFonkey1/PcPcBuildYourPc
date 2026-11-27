import axios from "axios";
import { parseApiBaseUrl } from "./config";

// VITE_API_BASE_URL is the backend origin WITHOUT the /api prefix;
// request paths passed to this client include /api (e.g. "/api/components").
// Vite exposes only variables prefixed with VITE_ to the browser bundle,
// so this must never hold secrets. Defaults to the local development backend.

const apiBaseUrl = parseApiBaseUrl(import.meta.env.VITE_API_BASE_URL);

const apiClient = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
});

export default apiClient;
