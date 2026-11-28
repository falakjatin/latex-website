import os from 'node:os'
import { existsSync } from 'node:fs'

import { initStore } from './store.js'
import { createApp } from './app.js'
import { detectEngine } from './latex.js'
import { allowedEmails, isAuthEnabled } from './auth.js'

if (existsSync('.env')) process.loadEnvFile()

const PORT = Number(process.env.PORT) || 3001
const HOST = process.env.HOST || '0.0.0.0'

function lanUrls(port) {
  const urls = []
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) {
        urls.push(`http://${address.address}:${port}`)
      }
    }
  }
  return urls
}

const app = createApp()

await initStore()

app.listen(PORT, HOST, async () => {
  const engine = await detectEngine()
  const authEnabled = isAuthEnabled()
  console.log(`\n  Resume Studio API  http://localhost:${PORT}`)
  if (HOST !== '127.0.0.1') {
    for (const url of lanUrls(PORT)) {
      console.log(`  On your network    ${url}`)
    }
    console.log(
      authEnabled
        ? '  Google sign-in is required. Use HTTPS for access from other devices.'
        : '  LAN access is enabled and has no authentication — use a trusted network.',
    )
  }
  if (authEnabled) {
    const allowlist = allowedEmails()
    console.log(
      `  Google sign-in:    enabled${
        allowlist.length > 0 ? ` (${allowlist.length} allowed email${allowlist.length === 1 ? '' : 's'})` : ''
      }`,
    )
  } else {
    console.log('  Google sign-in:    disabled (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)')
  }
  console.log(
    engine
      ? `  LaTeX engine: ${engine}\n`
      : '  LaTeX engine: none found. Run "brew install tectonic".\n',
  )
  if (process.env.NODE_ENV === 'production') {
    console.log(`  UI: http://localhost:${PORT}\n`)
  }
})
