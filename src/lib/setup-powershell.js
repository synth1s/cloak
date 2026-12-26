import { execFileSync } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'

const START = '# >>> cloak initialize >>>'
const END = '# <<< cloak initialize <<<'

export const PROFILE_BLOCK = [
  START,
  '# Added by @synth1s/cloak - managed block, do not edit',
  'cloak init powershell | Out-String | Invoke-Expression',
  END,
]

// --- Asking PowerShell ---

// PowerShell state inherited from the calling session gives wrong answers:
// PSModulePath from 7 breaks 5.1, and PSExecutionPolicyPreference is the
// policy of that one session, not of the next one.
export function childEnv(env) {
  const inherited = ['psmodulepath', 'psexecutionpolicypreference']
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !inherited.includes(key.toLowerCase())))
}

// Results travel as base64 so the console code page cannot corrupt them.
function askPowerShell(shell, script) {
  const wrapped = `$ErrorActionPreference = 'Stop'; $r = ConvertTo-Json -Compress -InputObject $(${script}); ` +
    '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($r))'
  const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', wrapped], {
    encoding: 'utf8',
    env: childEnv(process.env),
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 20000,
    windowsHide: true,
  })
  return JSON.parse(Buffer.from(output.trim(), 'base64').toString('utf8'))
}

export function getPowerShellInfo(shell) {
  return askPowerShell(shell, '@{ profile = "$PROFILE"; policy = "$(Get-ExecutionPolicy)" }')
}

export function isPolicyBlocking(policy) {
  return policy === 'Restricted' || policy === 'AllSigned'
}

// --- Detecting the calling shell ---

// Nearest first. Empty when the processes cannot be inspected.
export function listAncestors(pid = process.ppid) {
  try {
    return askPowerShell('powershell', `
      $list = @(); $id = ${Number(pid)}
      while ($id -and $list.Count -lt 10) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
        if (-not $p) { break }
        $list += @{ name = "$($p.Name)"; command = "$($p.CommandLine)" }
        $id = $p.ParentProcessId
      }
      , $list`)
  } catch {
    return []
  }
}

// npm and similar tools launch cloak through `cmd /c`, which is not the
// shell the user is typing in.
export function pickShell(ancestors) {
  for (const { name, command } of ancestors) {
    const shell = name.toLowerCase().replace(/\.exe$/, '')
    if (shell === 'powershell' || shell === 'pwsh') return shell
    if (shell === 'cmd' && !/\s\/c\b/i.test(command)) return 'cmd'
  }
  return null
}

// --- Editing the profile ---

function decode(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: buffer.toString('utf16le'), encode: s => Buffer.from(s, 'utf16le') }
  }
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    return {
      text: Buffer.from(buffer).swap16().toString('utf16le'),
      encode: s => Buffer.from(s, 'utf16le').swap16(),
    }
  }
  // latin1 maps bytes one to one, so UTF-8 and ANSI both survive unchanged.
  return { text: buffer.toString('latin1'), encode: s => Buffer.from(s, 'latin1') }
}

function addBlock(text) {
  const eol = text.includes('\r\n') || !text.includes('\n') ? '\r\n' : '\n'
  const block = PROFILE_BLOCK.join(eol)
  const lines = text.split(/\r?\n/).map(line => line.replace(/^(\ufeff|\u00ef\u00bb\u00bf)/, '').trim())
  const starts = lines.filter(line => line === START).length
  const ends = lines.filter(line => line === END).length

  if (starts === 0 && ends === 0) {
    if (lines.some(line => /^[^#]*\bcloak(\.cmd|\.ps1)? init (powershell|pwsh)\b/.test(line))) {
      return { status: 'manual' }
    }
    const isEmpty = lines.every(line => line === '')
    const separator = isEmpty ? '' : (text.endsWith('\n') ? eol : eol + eol)
    return { status: 'added', text: text + separator + block + eol }
  }

  const from = text.indexOf(START)
  const to = text.indexOf(END)
  if (starts !== 1 || ends !== 1 || to < from) return { status: 'malformed' }

  const updated = text.slice(0, from) + block + text.slice(to + END.length)
  return { status: updated === text ? 'unchanged' : 'updated', text: updated }
}

// Returns 'added', 'updated', 'unchanged', 'manual' (the user's own init line)
// or 'malformed' (broken separators). Writes only for the first two.
export function installToProfile(profilePath) {
  const exists = existsSync(profilePath)
  const { text, encode } = decode(exists ? readFileSync(profilePath) : Buffer.alloc(0))
  const result = addBlock(text)

  if (result.status === 'added' || result.status === 'updated') {
    mkdirSync(dirname(profilePath), { recursive: true })
    if (exists) copyFileSync(profilePath, profilePath + '.cloak-backup')
    writeFileSync(profilePath, encode(result.text))
  }
  return result.status
}
