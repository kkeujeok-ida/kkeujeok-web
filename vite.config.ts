import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// The short commit hash of the build, `unknown` when git is not there.
function commitHash(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'unknown'
  } catch {
    return 'unknown'
  }
}

// Dev only; the deploy does this with vercel.json and the files on disk.
// Vite already serves app.html for /app, but falls back to the landing for the other app paths
// and does not serve the index.html of a public/ folder.
const devPaths: Plugin = {
  name: 'dev-paths',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      req.url = req.url
        ?.replace(/^\/(app|admin|test\/pentips)\/?(?=\?|$)/, '/app.html')
        .replace(/^\/(en|(?:en\/)?(?:privacy|terms))\/?(?=\?|$)/, '/$1/index.html')
      next()
    })
  },
}

export default defineConfig({
  // The landing page (/) and the app (/app).
  build: { rolldownOptions: { input: ['index.html', 'app.html'] } },
  // Shown in the sync log export header.
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
    __BUILD_ID__: JSON.stringify(commitHash()),
    // The web has no build number apart from the commit.
    __BUILD_NUMBER__: JSON.stringify('unknown'),
  },
  plugins: [react(), devPaths],
  // The OAuth authorized origin includes the port, so never fall back to another one.
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'] },
})
