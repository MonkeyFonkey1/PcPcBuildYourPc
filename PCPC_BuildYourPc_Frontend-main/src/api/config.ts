const DEFAULT_API_BASE_URL = "http://localhost:3000";

// Keep this independent of Vite and Axios so the actual browser configuration
// parser can be tested with Node's built-in runner, without another dependency.
export function parseApiBaseUrl(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) {
    return DEFAULT_API_BASE_URL;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      `VITE_API_BASE_URL must be a valid URL in the form scheme://host[:port], for example ${DEFAULT_API_BASE_URL}.`
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("VITE_API_BASE_URL must use http or https.");
  }

  // Check the supplied form too: URL parsing otherwise silently repairs inputs
  // such as https:example.com, backslashes and paths ending in /.. .
  if (
    !/^https?:\/\/[^/?#\\\s]+\/?$/i.test(value) ||
    url.hostname.includes("*") ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    // Never echo the rejected value: it could contain a password or token.
    throw new Error(
      "VITE_API_BASE_URL must be the backend origin only, without a path, query, hash, credentials or wildcard host. The /api prefix belongs to the request paths."
    );
  }

  return url.origin;
}
