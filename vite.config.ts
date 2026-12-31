import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig(({ mode, command }) => ({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    command === 'build' && {
      name: 'local-content-policy',
      transformIndexHtml(html: string) {
        const policy =
          "default-src 'none'; script-src 'self' 'unsafe-inline' blob:; worker-src blob: 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; connect-src http://127.0.0.1:* http://localhost:* https:; base-uri 'none'; form-action 'none'"
        return html.replace(
          '<head>',
          '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">',
        )
      },
    },
    mode === 'offline' && viteSingleFile({ outputFileName: 'SpanAudit.html' }),
  ],
  build: {
    outDir: mode === 'offline' ? 'standalone' : 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 950,
    modulePreload: false,
  },
  test: { include: ['tests/**/*.test.ts'] },
}))
