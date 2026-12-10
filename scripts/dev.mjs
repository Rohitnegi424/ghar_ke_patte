import { createServer as createHttpServer } from 'node:http'
import { loadEnvFile } from 'node:process'
import { createServer as createViteServer, preview } from 'vite'
import health from '../api/health.js'

try { loadEnvFile('.env') } catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const { default: api } = await import('../api/room.js')
function roomMiddleware(req, res, next) {
  const path = req.url?.split('?')[0]
  if (path === '/api/room') {
    void api(req, res)
    return
  }
  if (path === '/api/health') return health(req, res)
  next()
}

const host = '0.0.0.0'
if (process.argv.includes('--preview')) {
  const server = await preview({
    preview: { host, port: Number(process.env.PORT || 4173), strictPort: true },
    plugins: [{ name: 'room-api', configurePreviewServer(vite) { vite.middlewares.use(roomMiddleware) } }]
  })
  server.printUrls()
} else {
  const vite = await createViteServer({
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] }
  })
  const server = createHttpServer((req, res) => roomMiddleware(req, res, () => vite.middlewares(req, res)))
  const port = Number(process.env.PORT || 5173)
  server.listen(port, host, () => {
    console.log(`Ghar ke Patte! is running at http://localhost:${port}`)
  })
  process.on('SIGINT', async () => {
    await vite.close()
    server.close()
  })
}
