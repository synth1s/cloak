import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import fs from 'fs'
import path from 'path'
import os from 'os'

const { childEnv, getPowerShellInfo } = await import('../src/lib/setup-powershell.js')

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))
const isWindows = process.platform === 'win32'

function available(shell) {
  return isWindows && spawnSync('where.exe', [`${shell}.exe`]).status === 0
}

// Runs in one real session; the fake claude records what it receives.
const SCENARIOS = String.raw`
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Step($n) { $env:STEP = $n }
function Note($v) { [IO.File]::AppendAllText($env:FAKE_OUT, (ConvertTo-Json -Compress @{ step = $env:STEP; note = "$v" }) + [Environment]::NewLine) }
cloak init powershell | Out-String | Invoke-Expression

Step 'plain';     claude
Step 'switch';    cloak switch work; Note $LASTEXITCODE; claude
Step 'again';     cloak switch work; Note $LASTEXITCODE; claude
Step 'whoami';    Note (cloak whoami)
Step 'missing';   cloak switch nope; Note $LASTEXITCODE; claude
Step 'dash-a';    claude -a home -p 'ciao mondo' --model x; Note $LASTEXITCODE
Step 'dash-a-missing'; claude -a nope -p x; Note $LASTEXITCODE
Step 'account';   claude account use work; Note (claude account whoami)
Step 'ddash';     claude mcp add x -- npx -y foo
Step 'ddash-a';   claude -a home mcp add x -- npx -y foo
Step 'ddash-pipe'; 'in' | claude -p -- '-weird'
Step 'ddash-later'; $null = 1; $r = claude a -- b -- c; Note $r
Step 'comma';     claude --setting-sources user,project -p x
Step 'number';    claude install 2.10
Step 'array';     $list = 'a b', 'c'; claude $list d
Step 'splat';     $opts = '-p', 'x'; claude @opts
Step 'stdin';     $OutputEncoding = [Text.UTF8Encoding]::new($true); [Console]::InputEncoding = [Text.UTF8Encoding]::new($true)
                  'one', "tw$([char]0xF2)" | claude -p; Note ([Console]::InputEncoding.GetPreamble().Length)
Step 'bind';      Set-Location $env:BOUND; cloak switch work; claude; Note (cloak whoami)
exit 0
`

for (const shell of ['powershell', 'pwsh']) {
  describe(`${shell} end to end`, { skip: !available(shell) && `${shell} not available`, timeout: 90000 }, () => {
    let TMP
    let home
    let steps
    let result

    before(async () => {
      TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cloak-test-'))
      home = path.join(TMP, 'Nicol\u00f2')
      const bin = path.join(TMP, 'bin')
      const bound = path.join(TMP, 'bound')
      const out = path.join(TMP, 'out.jsonl')
      for (const d of [bin, bound]) fs.mkdirSync(d)
      for (const n of ['work', 'home']) fs.mkdirSync(path.join(home, '.cloak', 'profiles', n), { recursive: true })
      fs.writeFileSync(path.join(bound, '.cloak'), 'home\n')
      fs.writeFileSync(out, '')
      fs.writeFileSync(path.join(bin, 'fake.cjs'), `
        const fs = require('fs')
        const piped = process.env.STEP === 'stdin' || process.env.STEP === 'ddash-pipe'
        fs.appendFileSync(process.env.FAKE_OUT, JSON.stringify({
          step: process.env.STEP,
          dir: process.env.CLAUDE_CONFIG_DIR ?? null,
          args: process.argv.slice(2),
          stdin: piped ? fs.readFileSync(0, 'utf8') : '',
        }) + '\\n')
        process.exitCode = 7`)
      const shim = (script) => `@"${process.execPath}" "${script}" %*\r\n`
      fs.writeFileSync(path.join(bin, 'claude.cmd'), shim(path.join(bin, 'fake.cjs')))
      fs.writeFileSync(path.join(bin, 'cloak.cmd'), shim(cli))
      const script = path.join(TMP, 'run.ps1')
      fs.writeFileSync(script, SCENARIOS)

      const env = childEnv(process.env)
      for (const k of Object.keys(env)) {
        if (['path', 'claude_config_dir', 'cloak_shell_integration'].includes(k.toLowerCase())) delete env[k]
      }
      Object.assign(env, { Path: `${bin};${process.env.PATH}`, HOME: home, FAKE_OUT: out, BOUND: bound })
      result = await new Promise((resolve) => {
        const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
          { env, cwd: TMP, stdio: ['ignore', 'pipe', 'pipe'] })
        let output = ''
        child.stdout.on('data', d => { output += d })
        child.stderr.on('data', d => { output += d })
        child.on('close', code => resolve({ code, output }))
      })
      steps = fs.readFileSync(out, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l))
    })

    after(() => fs.rmSync(TMP, { recursive: true, force: true }))

    const calls = (step) => steps.filter(s => s.step === step && s.args)
    const notes = (step) => steps.filter(s => s.step === step && 'note' in s).map(s => s.note)
    const dir = (name) => path.join(home, '.cloak', 'profiles', name)
    const args = (step) => calls(step).map(c => c.args)

    it('PS-01: the whole session runs without errors', () => {
      assert.equal(result.code, 0, result.output)
    })
    it('PS-02: no cloak means the default config', () => {
      assert.equal(calls('plain')[0].dir, null)
    })
    it('PS-03: switch sets the right directory under an accented home', () => {
      assert.equal(calls('switch')[0].dir, dir('work'))
      assert.deepEqual(notes('switch'), ['0'])
    })
    it('PS-04: switching to the active cloak keeps it', () => {
      assert.equal(calls('again')[0].dir, dir('work'))
      assert.deepEqual(notes('again'), ['0'])
      assert.deepEqual(notes('whoami'), ['work'])
    })
    it('PS-05: a missing cloak returns 1 and changes nothing', () => {
      assert.deepEqual(notes('missing'), ['1'])
      assert.equal(calls('missing')[0].dir, dir('work'))
    })
    it('PS-06: -a switches, forwards arguments and keeps the exit code', () => {
      assert.equal(calls('dash-a')[0].dir, dir('home'))
      assert.deepEqual(args('dash-a'), [['-p', 'ciao mondo', '--model', 'x']])
      assert.deepEqual(notes('dash-a'), ['7'])
    })
    it('PS-07: -a with a missing cloak does not launch claude', () => {
      assert.deepEqual(calls('dash-a-missing'), [])
      assert.deepEqual(notes('dash-a-missing'), ['1'])
    })
    it('PS-08: claude account routes to cloak', () => {
      assert.deepEqual(notes('account'), ['work'])
      assert.deepEqual(calls('account'), [])
    })
    it('PS-09: -- survives', () => {
      assert.deepEqual(args('ddash'), [['mcp', 'add', 'x', '--', 'npx', '-y', 'foo']])
      assert.deepEqual(args('ddash-a'), [['mcp', 'add', 'x', '--', 'npx', '-y', 'foo']])
      assert.deepEqual(args('ddash-pipe'), [['-p', '--', '-weird']])
      assert.deepEqual(args('ddash-later'), [['a', '--', 'b', '--', 'c']])
    })
    it('PS-10: comma lists and numbers arrive as typed', () => {
      assert.deepEqual(args('comma'), [['--setting-sources', 'user,project', '-p', 'x']])
      assert.deepEqual(args('number'), [['install', '2.10']])
    })
    it('PS-11: array variables and splatting expand to separate arguments', () => {
      assert.deepEqual(args('array'), [['a b', 'c', 'd']])
      assert.deepEqual(args('splat'), [['-p', 'x']])
    })
    it('PS-12: piped input reaches claude as UTF-8 without a BOM', () => {
      assert.equal(calls('stdin')[0].stdin.replace(/\r/g, ''), 'one\ntw\u00f2\n')
      assert.deepEqual(notes('stdin'), ['3'], 'the console input encoding is restored')
    })
    it('PS-13: a bound directory switches on launch', () => {
      assert.equal(calls('bind')[0].dir, dir('home'))
      assert.deepEqual(notes('bind'), ['home'])
    })
    it('PS-14: reports its profile path and execution policy', () => {
      const info = getPowerShellInfo(shell)
      assert.match(info.profile, /PowerShell_profile\.ps1$/)
      assert.match(info.policy, /^[A-Za-z]+$/)
    })
    it('PS-15: is recognised as the parent shell', () => {
      const mod = new URL('../src/lib/setup-powershell.js', import.meta.url).href
      const probe = path.join(TMP, 'probe.mjs')
      fs.writeFileSync(probe, `import { listAncestors, pickShell } from '${mod}'; console.log(pickShell(listAncestors()))`)
      const r = spawnSync(shell, ['-NoProfile', '-Command', `& '${process.execPath}' '${probe}'; exit 0`], { encoding: 'utf8', env: childEnv(process.env) })
      assert.equal(r.stdout.trim(), shell, r.stderr)
    })
  })
}
