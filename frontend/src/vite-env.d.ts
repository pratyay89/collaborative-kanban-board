/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend origin, e.g. https://kanban-api.onrender.com. Leave empty for same-origin. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
