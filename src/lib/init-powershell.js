// Shell integration for Windows PowerShell 5.1 and PowerShell 7+.
//
// Keep the script ASCII-only and never pass paths through stdout: PowerShell 5.1
// decodes native output with the console code page, which corrupts accented
// home directories. Cloak names are ASCII by validation, so only names travel.
const SCRIPT = String.raw`$env:CLOAK_SHELL_INTEGRATION = '1'

function global:__cloak_command {
  Get-Command $args[0] -CommandType Application, ExternalScript -ErrorAction Stop | Select-Object -First 1
}

# Wears a cloak in this session. Leaves cloak's exit code in $LASTEXITCODE.
function global:__cloak_switch {
  $cloakName = & (__cloak_command cloak) switch --print-name @args
  if ($LASTEXITCODE -eq 0 -and $cloakName) {
    $base = if ($env:HOME) { $env:HOME } elseif ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
    $env:CLAUDE_CONFIG_DIR = [IO.Path]::Combine($base, '.cloak', 'profiles', "$cloakName".Trim())
  }
}

# PowerShell functions drop the first --, split a,b into an array and reformat
# numbers; native commands do not. Recover what was typed from the source line,
# or return the arguments untouched when they cannot be matched one to one.
function global:__cloak_typed_args {
  $invocation = $args[0]
  $received = $args[1]
  $result = New-Object System.Collections.ArrayList
  foreach ($item in $received) { [void]$result.Add($item) }
  if ($invocation.OffsetInLine -lt 1 -or -not $invocation.Line) { return , $result.ToArray() }

  $source = $invocation.Line.Substring($invocation.OffsetInLine - 1)
  $ast = [Management.Automation.Language.Parser]::ParseInput($source, [ref]$null, [ref]$null)
  $command = $ast.Find({ $args[0] -is [Management.Automation.Language.CommandAst] }, $true)
  if (-not $command -or $command.GetCommandName() -ne $invocation.InvocationName) { return , $result.ToArray() }

  $typed = New-Object System.Collections.ArrayList
  $next = 0
  $dashes = $false
  foreach ($element in @($command.CommandElements | Select-Object -Skip 1)) {
    if (-not $dashes -and $element.Extent.Text -ceq '--') {
      $dashes = $true
      [void]$typed.Add('--')
      continue
    }
    $splatted = $element -is [Management.Automation.Language.VariableExpressionAst] -and $element.Splatted
    if ($splatted -or $next -ge $received.Count) { return , $result.ToArray() }
    if ($element -is [Management.Automation.Language.ArrayLiteralAst]) {
      [void]$typed.Add((@($received[$next]) -join ','))
    } elseif ($element -is [Management.Automation.Language.ConstantExpressionAst] -and
        $element -isnot [Management.Automation.Language.StringConstantExpressionAst]) {
      [void]$typed.Add($element.Extent.Text)
    } else {
      [void]$typed.Add($received[$next])
    }
    $next++
  }
  if ($next -ne $received.Count) { return , $result.ToArray() }
  return , $typed.ToArray()
}

function global:cloak {
  if ($args.Count -gt 0 -and $args[0] -in 'switch', 'use') {
    $rest = @($args | Select-Object -Skip 1)
    __cloak_switch @rest
  } else {
    & (__cloak_command cloak) @args
  }
}

function global:claude {
  # Native commands may write to stderr; never let that abort the function.
  $ErrorActionPreference = 'Continue'
  if ($args.Count -gt 0 -and $args[0] -ceq 'account') {
    $rest = @($args | Select-Object -Skip 1)
    cloak @rest
    return
  }

  $rest = __cloak_typed_args $MyInvocation $args
  if ($args.Count -gt 1 -and $args[0] -ceq '-a') {
    __cloak_switch $args[1]
    if ($LASTEXITCODE -ne 0) { return }
    $rest = @($rest | Select-Object -Skip 2)
  } elseif (Test-Path -LiteralPath '.cloak' -PathType Leaf) {
    $bound = "$(Get-Content -LiteralPath '.cloak' -Raw)".Trim()
    if ($bound) { __cloak_switch $bound 2>$null }
  }
  if ($env:CLAUDE_CONFIG_DIR) { & (__cloak_command cloak) context-bar claude }

  $claude = __cloak_command claude
  # Local to this function: piped text goes out as UTF-8 without a BOM,
  # instead of ASCII (5.1 default, accents become ?) or UTF-8 with a BOM.
  $OutputEncoding = [Text.UTF8Encoding]::new($false)
  if (-not $MyInvocation.ExpectingInput) { & $claude @rest; return }
  # 5.1 also writes a BOM when the console input encoding carries one (code page
  # 65001). Swap it for the same code page without a BOM, and put it back after.
  $console = [Console]::InputEncoding
  $swap = $console.CodePage -eq 65001 -and $console.GetPreamble().Length -gt 0
  if ($swap) { try { [Console]::InputEncoding = [Text.UTF8Encoding]::new($false) } catch { $swap = $false } }
  try { $input | & $claude @rest } finally { if ($swap) { [Console]::InputEncoding = $console } }
}
`

export function getPowerShellInitScript() {
  return SCRIPT
}
