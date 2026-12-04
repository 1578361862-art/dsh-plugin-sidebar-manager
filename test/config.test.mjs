import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { apply, readConfig, writeConfig } from '../index.js'

test('successful writes retain hidden, order, and collapsed group preferences', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sidebar-layout-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'config.json')
  const saved = writeConfig({
    groups: [{ id: 'news', name: 'News' }], placement: { daily: 'news' },
    hidden: ['radar'], order: ['daily', 'radar'], collapsed: ['news'],
  }, path)
  assert.deepEqual(readConfig(path), saved)
  assert.deepEqual(saved.hidden, ['radar'])
  assert.deepEqual(saved.order, ['daily', 'radar'])
  assert.deepEqual(saved.collapsed, ['news'])
})

test('a failed config replacement leaves the previous file and cleans the temporary file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sidebar-layout-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'config.json')
  writeConfig({ hidden: ['radar'] }, path)
  const original = await readFile(path)
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('simulated rename failure') })
  syncBuiltinESMExports()
  try {
    assert.throws(() => writeConfig({ hidden: ['daily'] }, path), /simulated rename failure/)
    assert.deepEqual(await readFile(path), original)
    assert.deepEqual(await readdir(dir), ['config.json'])
  } finally {
    rename.mock.restore()
    syncBuiltinESMExports()
  }
})

test('the config route rejects invalid writes and keeps the prior layout', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sidebar-layout-route-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  })
  const initial = writeConfig({ hidden: ['radar'] })
  let handle
  apply({ effect: (f) => f(), webServer: { register: (entry) => { handle = entry.handler } } })
  const write = async (payload, type) => {
    const req = Readable.from([Buffer.from(payload)])
    Object.assign(req, { url: '/sidebar-manager/config', method: 'PUT', headers: { 'content-type': type },
      socket: { remoteAddress: '127.0.0.1' } })
    let status
    await handle(req, { writeHead: (code) => { status = code }, end() {} })
    return status
  }
  assert.equal(await write('', 'application/json'), 400)
  assert.equal(await write('[]', 'application/json'), 400)
  assert.equal(await write('{"hidden":[]}', 'text/plain'), 415)
  assert.deepEqual(readConfig(), initial)
  assert.equal(await write('{"hidden":["daily"]}', 'application/json; charset=utf-8'), 200)
  assert.deepEqual(readConfig().hidden, ['daily'])
})
