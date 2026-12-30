#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { startStub, readFixture, importSSE } from '../lib/server.js'
import { MAX_BYTES } from '../lib/fixture.js'

const usage = `streamstub serve FILE [--port 4010] [--repeat] [--quiet]
streamstub run FILE -- PROGRAM [ARG...]
streamstub check FILE
streamstub import FILE.sse > fixture.json

Use - for stdin. Only text deltas are imported. Review the resulting text before sharing.
Run passes OPENAI_BASE_URL and a dummy OPENAI_API_KEY to the program.
Use a client that honors these variables. Network access is not sandboxed.`

async function read(file) {
  if (file !== '-') {
    const meta = await stat(file)
    if (!meta.isFile() || meta.size > MAX_BYTES) throw new Error('Expected a file of at most 2 MiB')
    return readFile(file, 'utf8')
  }
  let size = 0
  const chunks = []
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > MAX_BYTES) throw new Error('Input exceeds 2 MiB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function main([op, file, ...args]) {
  if ((op === '--help' || op === '-h') && file === undefined) {
    console.log(usage)
    return
  }
  if (!['run', 'check', 'import', 'serve'].includes(op) || !file) throw new Error(usage)
  if (op === 'import' || op === 'check') {
    if (args.length) throw new Error(usage)
    const text = await read(file)
    if (op === 'import') console.log(JSON.stringify(importSSE(text), null, 2))
    else console.log('Valid fixture with ' + readFixture(text).steps.length + ' step(s)')
    return
  }
  const fixture = readFixture(await read(file))
  if (op === 'run') {
    if (args.shift() !== '--' || !args.length) throw new Error(usage)
    const stub = await startStub(fixture)
    try {
      const child = spawn(args[0], args.slice(1), {
        stdio: 'inherit',
        shell: false,
        env: { ...process.env, OPENAI_BASE_URL: stub.baseURL, OPENAI_API_KEY: 'local-only' },
      })
      const code = await new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('exit', (code) => resolve(code ?? 1))
      })
      if (code !== 0) {
        process.exitCode = code
        return
      }
      try {
        stub.assertDone()
      } catch (e) {
        console.error('streamstub: ' + e.message)
        process.exitCode = 1
        return
      }
      console.error('streamstub: matched ' + fixture.steps.length + ' step(s)')
    } finally {
      await stub.close()
    }
    return
  }
  let port = 4010,
    repeat = false,
    quiet = false
  const seen = new Set()
  while (args.length) {
    const option = args.shift()
    if (seen.has(option)) throw new Error('Duplicate option: ' + option)
    seen.add(option)
    if (option === '--repeat') repeat = true
    else if (option === '--quiet') quiet = true
    else if (option === '--port') {
      const value = args.shift()
      if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error('Port must be 0 to 65535')
      port = Number(value)
    } else throw new Error(usage)
  }
  const stub = await startStub(fixture, {
    port,
    repeat,
    onRequest: (entry) => {
      if (!quiet) console.error(JSON.stringify(entry))
    },
  })
  console.log(stub.baseURL)
  const close = () => void stub.close()
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}

main(process.argv.slice(2)).catch((e) => {
  console.error('streamstub: ' + (e.code || e.message))
  process.exitCode = 2
})
