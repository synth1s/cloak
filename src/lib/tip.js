import { shellIntegrationTip, powershellIntegrationTip } from './messages.js'
import { getRcFilePath, isNativeWindows } from './setup.js'

export function showTipIfNeeded(system) {
  if (process.env.CLOAK_SHELL_INTEGRATION === '1') return
  if (process.env.CLOAK_TIP_SHOWN === '1') return
  if (!process.stdout.isTTY) return

  process.stderr.write(isNativeWindows(system)
    ? powershellIntegrationTip()
    : shellIntegrationTip(getRcFilePath()))

  process.env.CLOAK_TIP_SHOWN = '1'
}
