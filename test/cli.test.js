import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
function cli(args, input) {
  return spawnSync(process.execPath, ['bin/streamstub.js', ...args], {
    encoding: 'utf8',
    input,
    timeout: 15000,
  })
}
test('check supports stdin and rejects invalid files or flags before listening', () => {
  assert.equal(cli(['check', '-'], readFileSync('examples/retry.json')).status, 0)
  assert.equal(cli(['check', '-'], '{}').status, 2)
  assert.equal(cli(['serve', 'examples/retry.json', '--port', '65536']).status, 2)
})
test('rejects ambiguous invocations before running a test or starting a listener', () => {
  assert.equal(cli(['--help']).status, 0)
  for (const args of [
    [],
    ['--help', 'run', 'examples/retry.json'],
    ['serve', 'examples/retry.json', '--port', '0', '--port', '0'],
    ['serve', 'examples/retry.json', '--repeat', '--repeat'],
  ]) {
    assert.equal(cli(args).status, 2)
  }
})
test('import prints clean fixture JSON to stdout', () => {
  const r = cli(['import', 'examples/example.sse'])
  assert.equal(r.status, 0)
  assert.deepEqual(JSON.parse(r.stdout).steps[0].chunks, ['Hello', ' from a recording.'])
})
test('run distinguishes missing calls, child errors and successful SDK client', () => {
  const cmd = ['run', 'examples/retry.json', '--', process.execPath]
  assert.equal(cli([...cmd, '-e', 'process.exit(0)']).status, 1)
  assert.equal(cli([...cmd, '-e', 'process.exit(5)']).status, 5)
  const r = cli([...cmd, 'examples/client.js'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /passed on retry/)
})
