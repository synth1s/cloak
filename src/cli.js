#!/usr/bin/env node

import { program } from 'commander'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

import { showTipIfNeeded } from './lib/tip.js'
import { renderContextBar } from './lib/context-bar.js'
import { createAccount } from './commands/create.js'
import { switchAccount } from './commands/switch.js'
import { listAccounts } from './commands/list.js'
import { deleteAccount } from './commands/delete.js'
import { whoami } from './commands/whoami.js'
import { renameAccount } from './commands/rename.js'
import { bindAccount } from './commands/bind.js'
import { unbindAccount } from './commands/unbind.js'
import { initShell } from './commands/init.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'))

showTipIfNeeded()

// Extract these before commander parses (internal flags, not user-facing)
const _printEnv = process.argv.includes('--print-env')
const _printName = process.argv.includes('--print-name')
const argv = process.argv.filter(a => a !== '--print-env' && a !== '--print-name')

program
  .name('cloak')
  .description('Cloak your Claude. Switch identities in seconds.')
  .version(pkg.version)
  .addHelpText('after', `
Quick start:
  cloak create work              Save your current Claude session
  cloak create home              Save another session
  cloak switch work              Switch to a cloak
  cloak list                     See all your cloaks

Auto-switch by directory:
  cloak bind work                Bind current directory to a cloak
  cd ~/project && claude         Auto-uses the bound cloak

Shell integration (recommended):
  eval "$(cloak init)"           Add to .bashrc/.zshrc for:
                                 On PowerShell, run "cloak switch <name>" to set it up
  claude -a work                 Switch and launch Claude in one step
  claude account switch work     Same as cloak switch
  claude account list            Same as cloak list

Learn more: https://github.com/synth1s/cloak`)

program
  .command('create [name]')
  .description('Save current session as a new cloak')
  .action((name) => {
    renderContextBar('create')
    return createAccount(name)
  })

program
  .command('switch [name]')
  .alias('use')
  .description('Wear a different cloak (omit name to pick from a list)')
  .action((name) => {
    if (!_printEnv && !_printName) renderContextBar('switch')
    return switchAccount(name, { printEnv: _printEnv, printName: _printName })
  })

program
  .command('list')
  .alias('ls')
  .description('See all cloaks in your wardrobe')
  .action(() => {
    renderContextBar('list')
    return listAccounts()
  })

program
  .command('delete <name>')
  .alias('rm')
  .description('Discard a cloak')
  .action((name) => {
    renderContextBar('delete')
    return deleteAccount(name)
  })

program
  .command('whoami')
  .description('Which cloak are you wearing?')
  .action(() => {
    renderContextBar('whoami')
    return whoami()
  })

program
  .command('rename <old> <new>')
  .description('Rename a cloak')
  .action((oldName, newName) => {
    renderContextBar('rename')
    return renameAccount(oldName, newName)
  })

program
  .command('bind <name>')
  .description('Bind this directory to a cloak')
  .action((name) => {
    renderContextBar('bind')
    return bindAccount(name)
  })

program
  .command('unbind')
  .description('Unbind this directory')
  .action(() => {
    renderContextBar('unbind')
    return unbindAccount()
  })

program
  .command('context-bar', { hidden: true })
  .argument('<command>')
  .description('Show context bar')
  .action((cmd) => renderContextBar(cmd))

program
  .command('init [shell]')
  .description('Output shell integration code (bash, zsh or powershell)')
  .action(initShell)

program.parse(argv)
