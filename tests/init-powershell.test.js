import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const { getInitScript, getInitScriptFor } = await import('../src/commands/init.js')

describe('init powershell', () => {
  it('IP-01: no shell, bash and zsh return the unchanged POSIX script', () => {
    for (const shell of [undefined, 'bash', 'zsh']) {
      assert.equal(getInitScriptFor(shell), getInitScript())
    }
  })

  it('IP-02: powershell and pwsh return the same PowerShell script', () => {
    const script = getInitScriptFor('powershell')
    assert.equal(getInitScriptFor('pwsh'), script)
    assert.ok(script.includes('function global:cloak'))
    assert.ok(script.includes('function global:claude'))
    assert.ok(script.includes("$env:CLOAK_SHELL_INTEGRATION = '1'"))
  })

  it('IP-03: unknown shell returns null', () => {
    assert.equal(getInitScriptFor('fish'), null)
  })

  it('IP-04: script is pure ASCII so console code pages cannot corrupt it', () => {
    assert.match(getInitScriptFor('powershell'), /^[\x00-\x7F]*$/)
  })

  it('IP-05: script asks for the name, never for a path', () => {
    const script = getInitScriptFor('powershell')
    assert.ok(script.includes('--print-name'))
    assert.ok(!script.includes('--print-env'))
  })
})
