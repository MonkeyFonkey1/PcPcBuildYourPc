/// <reference types="vite/client" />

interface ImportMetaEnv {
    /** Backend origin WITHOUT the /api prefix, e.g. http://localhost:3000. Public by design; never a secret. */
    readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
