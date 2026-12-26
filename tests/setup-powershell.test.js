import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import os from 'os'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cloak-test-'))
process.env.HOME = TMP
delete process.env.CLAUDE_CONFIG_DIR

const { detectShell } = await import('../src/lib/setup.js')
const {
  PROFILE_BLOCK, pickShell, childEnv, isPolicyBlocking, installToProfile,
} = await import('../src/lib/setup-powershell.js')
const { switchAccount } = await import('../src/commands/switch.js')
const { profileDir } = await import('../src/lib/paths.js')

const START = '# >>> cloak initialize >>>'
const END = '# <<< cloak initialize <<<'
const LINE = 'cloak init powershell | Out-String | Invoke-Expression'
const profile = path.join(TMP, 'Documents', 'PowerShell', 'profile.ps1')
const backup = profile + '.cloak-backup'
const crlfBlock = PROFILE_BLOCK.join('\r\n') + '\r\n'

function seed(content) {
  fs.mkdirSync(path.dirname(profile), { recursive: true })
  fs.writeFileSync(profile, content)
}
const read = () => fs.readFileSync(profile, 'utf8')

async function runSwitch(options) {
  const saved = { log: console.log, error: console.error, exit: process.exit }
  let stdout = ''
  let stderr = ''
  let code = null
  console.log = (...a) => { stdout += a.join(' ') + '\n' }
  console.error = (...a) => { stderr += a.join(' ') + '\n' }
  process.exit = (c) => { code = c }
  try { await switchAccount('work', options) } finally {
    console.log = saved.log
    console.error = saved.error
    process.exit = saved.exit
  }
  return { stdout, stderr, code }
}

describe('setup powershell', () => {
  beforeEach(() => {
    delete process.env.CLAUDE_CONFIG_DIR
    fs.rmSync(path.join(TMP, 'Documents'), { recursive: true, force: true })
    fs.rmSync(path.join(TMP, '.bashrc'), { force: true })
    fs.mkdirSync(profileDir('work'), { recursive: true })
  })
  after(() => fs.rmSync(TMP, { recursive: true, force: true }))

  it('SP-01: $SHELL or a non-Windows platform always means posix', () => {
    const never = () => assert.fail('must not inspect processes')
    assert.equal(detectShell({ platform: 'win32', env: { SHELL: '/usr/bin/bash' }, ancestors: never }), 'posix')
    assert.equal(detectShell({ platform: 'linux', env: {}, ancestors: never }), 'posix')
  })

  it('SP-02: Windows without $SHELL inspects the parent processes', () => {
    const ancestors = () => [{ name: 'pwsh.exe', command: 'pwsh' }]
    assert.equal(detectShell({ platform: 'win32', env: {}, ancestors }), 'pwsh')
  })

  it('SP-03: picks the nearest shell, looking through shims', () => {
    const ps = { name: 'powershell.exe', command: 'powershell.exe' }
    const cmd = { name: 'cmd.exe', command: '"C:\\Windows\\system32\\cmd.exe"' }
    const shim = { name: 'cmd.exe', command: 'C:\\Windows\\system32\\cmd.exe /c ""C:\\npm\\cloak.cmd" switch work"' }
    assert.equal(pickShell([ps]), 'powershell')
    assert.equal(pickShell([{ name: 'volta-shim.exe', command: '' }, ps]), 'powershell')
    assert.equal(pickShell([shim, ps]), 'powershell')
    assert.equal(pickShell([cmd, ps]), 'cmd')
    assert.equal(pickShell([{ name: 'explorer.exe', command: '' }]), null)
    assert.equal(pickShell([]), null)
  })

  it('SP-04: child env drops inherited PowerShell state, whatever its case', () => {
    assert.deepEqual(
      childEnv({ PSModulePath: 'x', PSMODULEPATH: 'y', PSExecutionPolicyPreference: 'Bypass', Path: 'p' }),
      { Path: 'p' })
  })

  it('SP-05: only Restricted and AllSigned block the profile', () => {
    assert.deepEqual(['Restricted', 'AllSigned', 'RemoteSigned', 'Unrestricted', 'Bypass'].map(isPolicyBlocking),
      [true, true, false, false, false])
  })

  it('SP-06: creates the folder and file when missing', () => {
    assert.equal(installToProfile(profile), 'added')
    assert.equal(read(), crlfBlock)
    assert.ok(!fs.existsSync(backup))
  })

  it('SP-07: block has start and end separators around the init line', () => {
    assert.equal(PROFILE_BLOCK[0], START)
    assert.equal(PROFILE_BLOCK.at(-1), END)
    assert.ok(PROFILE_BLOCK.includes(LINE))
  })

  it('SP-08: empty profile gets just the block', () => {
    seed('')
    assert.equal(installToProfile(profile), 'added')
    assert.equal(read(), crlfBlock)
  })

  it('SP-09: appends after existing content and backs it up', () => {
    seed('Set-Alias g git')
    assert.equal(installToProfile(profile), 'added')
    assert.equal(read(), 'Set-Alias g git\r\n\r\n' + crlfBlock)
    assert.equal(fs.readFileSync(backup, 'utf8'), 'Set-Alias g git')
  })

  it('SP-10: keeps LF line endings', () => {
    seed('$a = 1\n')
    installToProfile(profile)
    assert.equal(read(), '$a = 1\n\n' + PROFILE_BLOCK.join('\n') + '\n')
  })

  it('SP-11: reinstall changes nothing and writes no backup', () => {
    installToProfile(profile)
    const before = read()
    assert.equal(installToProfile(profile), 'unchanged')
    assert.equal(read(), before)
    assert.ok(!fs.existsSync(backup))
  })

  it('SP-12: outdated block is replaced in place, the rest is untouched', () => {
    seed(`# top\r\n${START}\r\nold stuff\r\n${END}\r\n\r\n\r\n\r\n# bottom`)
    assert.equal(installToProfile(profile), 'updated')
    assert.equal(read(), `# top\r\n${crlfBlock}\r\n\r\n\r\n# bottom`)
  })

  it('SP-13: missing, reversed or repeated separators are never modified', () => {
    for (const bad of [`${START}\nx\n`, `x\n${END}\n`, `${END}\n${START}\n`, `${START}\n${END}\n${START}\n${END}\n`]) {
      seed(bad)
      assert.equal(installToProfile(profile), 'malformed')
      assert.equal(read(), bad)
      assert.ok(!fs.existsSync(backup))
    }
  })

  it('SP-14: a hand-written init line counts as installed, a commented one does not', () => {
    seed(LINE + '\n')
    assert.equal(installToProfile(profile), 'manual')
    assert.equal(read(), LINE + '\n')
    seed('# ' + LINE + '\n')
    assert.equal(installToProfile(profile), 'added')
  })

  it('SP-15: preserves the encoding of existing profiles', () => {
    const text = "$x = 'Nicol\u00f2'\r\n"
    const expected = text + '\r\n' + crlfBlock
    const be = (s) => Buffer.from(s, 'utf16le').swap16()
    const encodings = {
      utf8: (s) => Buffer.from(s),
      utf8bom: (s) => Buffer.from('\ufeff' + s),
      ansi: (s) => Buffer.from(s, 'latin1'),
      utf16le: (s) => Buffer.from('\ufeff' + s, 'utf16le'),
      utf16be: (s) => be('\ufeff' + s),
    }
    for (const [name, encode] of Object.entries(encodings)) {
      seed(encode(text))
      installToProfile(profile)
      assert.deepEqual(fs.readFileSync(profile), encode(expected), name)
      assert.equal(installToProfile(profile), 'unchanged', name)
    }
  })

  it('SP-16: auto setup writes the profile and never a .bashrc', async () => {
    const { stdout } = await runSwitch({
      shell: 'powershell', setupChoice: 'auto', powershellInfo: { profile, policy: 'RemoteSigned' },
    })
    assert.equal(read(), crlfBlock)
    assert.ok(stdout.includes('. $PROFILE; cloak switch work'))
    assert.ok(!fs.existsSync(path.join(TMP, '.bashrc')))
  })

  it('SP-17: manual setup shows the block and writes nothing', async () => {
    const { stdout } = await runSwitch({
      shell: 'pwsh', setupChoice: 'manual', powershellInfo: { profile, policy: 'RemoteSigned' },
    })
    for (const line of PROFILE_BLOCK) assert.ok(stdout.includes(line), line)
    assert.ok(!fs.existsSync(profile))
  })

  it('SP-18: a blocking policy stops the setup and explains why', async () => {
    const { stderr, code } = await runSwitch({
      shell: 'powershell', setupChoice: 'auto', powershellInfo: { profile, policy: 'Restricted' },
    })
    assert.equal(code, 1)
    assert.ok(stderr.includes('Restricted'))
    assert.ok(stderr.includes('Set-ExecutionPolicy'))
    assert.ok(!fs.existsSync(profile))
  })

  it('SP-19: cmd is reported as unsupported and writes nothing', async () => {
    const { stderr, code } = await runSwitch({ shell: 'cmd', setupChoice: 'auto' })
    assert.equal(code, 1)
    assert.ok(stderr.includes('PowerShell'))
    assert.ok(!fs.existsSync(path.join(TMP, '.bashrc')))
  })

  it('SP-20: malformed block is reported with exit code 1', async () => {
    seed(START + '\n')
    const { stderr, code } = await runSwitch({
      shell: 'powershell', setupChoice: 'auto', powershellInfo: { profile, policy: 'RemoteSigned' },
    })
    assert.equal(code, 1)
    assert.ok(stderr.includes(END))
    assert.equal(read(), START + '\n')
  })
})
