import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { pathToFileURL } from 'node:url'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
}
export function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const file = basename(new URL(req.url, 'http://localhost').pathname) || 'index.html'
    const type = types[extname(file)]
    if (type)
      try {
        const bytes = await readFile(new URL('../dist/' + file, import.meta.url))
        res.writeHead(200, { 'Content-Type': type }).end(bytes)
        return
      } catch {}
    res.writeHead(404).end()
  })
  return new Promise((resolve, reject) =>
    server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)),
  )
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serve(Number(process.env.PORT || 4206))
  console.log('http://127.0.0.1:' + server.address().port)
}
