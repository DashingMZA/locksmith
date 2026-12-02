/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Where the waiting list form posts. Unset, the form says the list is not connected. */
  readonly VITE_WAITLIST_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
