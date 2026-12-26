import inquirer from 'inquirer'
import { profileDir, profileExists, getActiveProfile, listProfileNames } from '../lib/paths.js'
import { validateAccountName } from '../lib/validate.js'
import { detectShell, getRcFilePath, isAlreadyInstalled, installToRcFile } from '../lib/setup.js'
import { getPowerShellInfo, installToProfile, isPolicyBlocking } from '../lib/setup-powershell.js'
import * as msg from '../lib/messages.js'

async function askSetupChoice(options) {
  if (options.setupChoice !== undefined) return options.setupChoice
  const answer = await inquirer.prompt([{
    type: 'list',
    name: 'choice',
    message: msg.prompts.setupChoice,
    choices: [
      { name: msg.prompts.setupAuto, value: 'auto' },
      { name: msg.prompts.setupManual, value: 'manual' },
    ],
  }])
  return answer.choice
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

async function setupPowerShell(shell, name, options) {
  let info = options.powershellInfo
  if (!info) {
    try {
      info = getPowerShellInfo(shell)
    } catch {
      return fail(msg.powershellUnavailable())
    }
  }
  if (isPolicyBlocking(info.policy)) return fail(msg.policyBlocksProfile(info.policy))

  console.log('\n' + msg.switchRequired() + '\n')

  if (await askSetupChoice(options) !== 'auto') {
    console.log(msg.powershellManualCommand(info.profile, name))
    return
  }

  const status = installToProfile(info.profile)
  if (status === 'malformed') return fail(msg.profileMalformed(info.profile))
  console.log(status === 'added' || status === 'updated'
    ? msg.shellIntegrationAdded(info.profile)
    : msg.alreadyInstalled(info.profile))
  console.log(msg.powershellRunCommand(name))
}

export async function switchAccount(name, options = {}) {
  // No name given — show an interactive picker of available cloaks.
  if (!name) {
    const names = listProfileNames().sort()
    if (names.length === 0) {
      console.error(msg.noCloaksYet())
      console.error(msg.suggestCreate())
      process.exit(1)
      return
    }

    let choice = options.pickChoice
    if (choice === undefined) {
      const active = getActiveProfile()
      // Render the picker on stderr so stdout stays clean for eval (--print-env).
      const prompt = inquirer.createPromptModule({ output: process.stderr })
      try {
        const answer = await prompt([{
          type: 'list',
          name: 'name',
          message: msg.prompts.switchPick,
          default: active || undefined,
          choices: names.map(n => ({
            name: n === active ? `${n} (current)` : n,
            value: n,
          })),
        }])
        choice = answer.name
      } catch {
        // Picker aborted (Ctrl-C / EOF) — leave stdout empty so eval is a no-op.
        console.error(msg.cancelled())
        return
      }
    }
    name = choice
  }

  const validation = validateAccountName(name)
  if (!validation.valid) {
    console.error(msg.validationError(validation.error))
    process.exit(1)
    return
  }

  if (!profileExists(name)) {
    console.error(msg.accountNotFound(name))
    console.error(msg.suggestCreate(name))
    process.exit(1)
    return
  }

  const active = getActiveProfile()
  if (active === name) {
    // Always stderr — stdout is reserved for eval-able output when --print-env
    console.error(msg.alreadyWearing(name))
    return
  }

  const dir = profileDir(name)

  if (options.printName) {
    // The caller builds the path itself: names are ASCII, paths may not be.
    process.stdout.write(name + '\n')
    process.stderr.write(msg.cloakSwitched(name) + '\n')
    return
  }

  if (options.printEnv) {
    process.stdout.write(msg.printEnvExport(dir))
    // Confirmation to stderr so it doesn't interfere with eval
    process.stderr.write(msg.cloakSwitched(name) + '\n')
    return
  }

  // No shell integration — prompt user to set it up
  const shell = options.shell || detectShell()
  if (shell === 'powershell' || shell === 'pwsh') return setupPowerShell(shell, name, options)
  if (shell !== 'posix') return fail(msg.shellNotSupported())

  console.log('\n' + msg.switchRequired() + '\n')

  const choice = await askSetupChoice(options)
  const rcFile = getRcFilePath()

  if (choice === 'auto') {
    if (!isAlreadyInstalled(rcFile)) {
      installToRcFile(rcFile)
      console.log(msg.shellIntegrationAdded(rcFile))
    } else {
      console.log(msg.alreadyInstalled(rcFile))
    }
    console.log(msg.setupRunCommand(rcFile, name))
  } else {
    console.log(msg.setupManualCommand(rcFile, name))
  }
}
