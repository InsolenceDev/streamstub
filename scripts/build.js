import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'

await mkdir('dist', { recursive: true })
await build({
  entryPoints: ['src/app.js', 'src/style.css'],
  outdir: 'dist',
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  legalComments: 'inline',
  external: ['*.woff2'],
})
for (const file of ['index.html', 'mark.svg']) await copyFile('src/' + file, 'dist/' + file)
await copyFile(
  'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  'dist/manrope.woff2',
)
await copyFile(
  'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
  'dist/plex.woff2',
)
const licenses = []
for (const name of [
  '@fontsource-variable/manrope',
  '@fontsource/ibm-plex-mono',
  'eventsource-parser',
  'lucide',
]) {
  licenses.push(name + '\n' + (await readFile('node_modules/' + name + '/LICENSE', 'utf8')))
}
await writeFile('dist/credits.txt', licenses.join('\n\n'))
