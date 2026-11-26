import axios from "axios";

// VITE_API_BASE_URL is the backend origin WITHOUT the /api prefix;
// request paths passed to this client include /api (e.g. "/api/components").
// Vite exposes only variables prefixed with VITE_ to the browser bundle,
// so this must never hold secrets. Defaults to the local development backend.

const DEFAULT_API_BASE_URL = "http://localhost:3000";

// The backend authorizes requests by exact origin, so a base with a path or
// other non-origin content would silently fail CORS. Fail loudly instead.
function parseApiBaseUrl(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) {
    return DEFAULT_API_BASE_URL;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      `VITE_API_BASE_URL "${value}" is not a valid URL. Use the full form scheme://host[:port], for example ${DEFAULT_API_BASE_URL}.`
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `VITE_API_BASE_URL "${value}" must use http or https.`
    );
  }

  if (
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error(
      `VITE_API_BASE_URL "${value}" must be the backend origin only, without a path, query, hash or credentials, for example ${url.origin}. The /api prefix belongs to the request paths.`
    );
  }

  return url.origin;
}

const apiBaseUrl = parseApiBaseUrl(import.meta.env.VITE_API_BASE_URL);

const apiClient = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
});

export default apiClient;
