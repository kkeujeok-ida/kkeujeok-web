/// <reference types="vite/client" />

declare const __APP_VERSION__: string
declare const __BUILD_ID__: string
declare const __BUILD_NUMBER__: string

interface ImportMetaEnv {
  // Undefined until .env.local exists.
  readonly VITE_GOOGLE_CLIENT_ID?: string
  readonly VITE_MARKET_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
