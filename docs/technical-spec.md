# Technical Specification — @synth1s/cloak

## 1. Stack

| Component | Choice | Rationale |
|-----------|--------|-----------|
| Runtime | Node.js >= 20 (ESM) | Claude Code users already have Node.js installed. Floor is set by commander, which requires >=20 from v14 |
| Distribution | npm | One `npm i -g` and you're ready. Supports `npx` without install |
| Command parser | [commander](https://www.npmjs.com/package/commander) | Industry standard for Node.js CLIs. Lightweight, stable |
| Colored output | [chalk](https://www.npmjs.com/package/chalk) | Zero dependencies (v5+). Native ESM |
| Interactive prompts | [inquirer](https://www.npmjs.com/package/inquirer) | Confirmation and input prompts. Widely adopted |
| Tests | `node:test` + `node:assert` | Native to Node.js 18+. Zero extra dependencies |

**References:**
- [commander](https://www.npmjs.com/package/commander) — 26k+ GitHub stars
- [chalk](https://www.npmjs.com/package/chalk) — native ESM since v5, zero dependencies
- [inquirer](https://www.npmjs.com/package/inquirer) — interactive prompts, widely adopted
- [node:test](https://nodejs.org/docs/latest-v18.x/api/test.html) — Node.js built-in test runner

---

## 2. Project structure

```
@synth1s/cloak/
├── src/
│   ├── cli.js              # Entry point for the cloak binary
│   ├── commands/
│   │   ├── create.js        # claude account create
│   │   ├── switch.js        # claude account switch / use
│   │   ├── list.js          # claude account list / ls
│   │   ├── delete.js        # claude account delete / rm
│   │   ├── whoami.js        # claude account whoami
│   │   ├── rename.js        # claude account rename
│   │   └── init.js          # cloak init (shell integration)
│   └── lib/
│       ├── paths.js         # Path constants and directory helpers
│       ├── validate.js      # Account name validation
│       ├── tip.js           # First-run shell integration tip
│       ├── setup.js         # Shell detection and setup for bash/zsh
│       ├── setup-powershell.js # Setup for PowerShell ($PROFILE)
│       ├── init-powershell.js  # PowerShell integration script
│       ├── messages.js      # Centralized user-facing messages (i18n-ready)
│       └── context-bar.js   # Universal context bar (status indicator)
├── tests/
│   ├── validate.test.js
│   ├── paths.test.js
│   ├── create.test.js
│   ├── whoami.test.js
│   ├── list.test.js
│   ├── switch.test.js
│   ├── delete.test.js
│   ├── rename.test.js
│   ├── context-bar.test.js
│   ├── init.test.js
│   ├── init-powershell.test.js
│   ├── setup-powershell.test.js
│   ├── powershell.test.js   # end to end, Windows only
│   ├── tip.test.js
│   └── setup.test.js
├── docs/
│   ├── requirements.md      # Requirements and use cases
│   └── technical-spec.md    # This document
├── package.json
├── README.md
├── CLAUDE.md
├── LICENSE
└── .npmignore
```

---

## 3. User interface

Cloak exposes two entry points:

### 3.1 The `cloak` binary (primary mode — no setup required)

Installed via npm. All commands work immediately after install.

```
cloak create [name]                 → creates an account
cloak switch <name> [--print-env]   → sets CLAUDE_CONFIG_DIR (prints export command)
cloak list                          → lists accounts
cloak whoami                        → shows active account
cloak delete <name>                 → deletes an account
cloak rename <old> <new>            → renames an account
cloak init [shell]                  → emits shell integration code (optional)
```

### 3.2 The `claude` shell function (optional — via shell integration)

After `eval "$(cloak init)"`, the `claude` command is extended with syntax sugar:

```
claude account create [name]      → routes to: cloak create
claude account switch <name>      → routes to: cloak switch (with eval)
claude account use <name>         → alias for switch
claude account list               → routes to: cloak list
claude account ls                 → alias for list
claude account delete <name>      → routes to: cloak delete
claude account rm <name>          → alias for delete
claude account whoami             → routes to: cloak whoami
claude account rename <a> <b>     → routes to: cloak rename
claude -a <name> [args...]        → eval switch + command claude
claude [anything else]            → passes through to original claude
```

---

## 4. Modules and contracts

### 4.1 `src/lib/paths.js` — Path constants and helpers

Centralizes all system paths. No other module should construct paths directly.

```js
// Constants
export const HOME              // os.homedir()
export const CLOAK_DIR         // ~/.cloak/
export const PROFILES_DIR      // ~/.cloak/profiles/

// Source resolution (where Claude Code files are right now)
export function claudeAuthPath()
// → $CLAUDE_CONFIG_DIR/.claude.json (if env var is set)
// → ~/.claude.json (default)

export function claudeSettingsPath()
// → $CLAUDE_CONFIG_DIR/settings.json (if env var is set)
// → ~/.claude/settings.json (default)

// Account paths
export function profileDir(name)           // → ~/.cloak/profiles/<name>/
export function profileAuthPath(name)      // → ~/.cloak/profiles/<name>/.claude.json
export function profileSettingsPath(name)  // → ~/.cloak/profiles/<name>/settings.json

// Operations
export function ensureProfilesDir()        // Creates PROFILES_DIR if missing
export function profileExists(name)        // → boolean (directory exists?)
export function listProfileNames()         // → string[] (subdirectory names)
export function getActiveProfile()         // → string | null (extracts name from CLAUDE_CONFIG_DIR)
export function getAccountEmail(name)      // → string | null (reads oauthAccount.emailAddress from profile's .claude.json)
```

**`getActiveProfile()` logic:**
1. Reads `process.env.CLAUDE_CONFIG_DIR`
2. If not set → returns `null`
3. If set, checks whether the path is inside `PROFILES_DIR`
4. If yes → extracts and returns the account name
5. If no → returns `null` (CLAUDE_CONFIG_DIR points elsewhere)

---

### 4.2 `src/lib/tip.js` — First-run shell integration tip

Displays a one-time, non-blocking suggestion to set up shell integration.

```js
export function showTipIfNeeded()
// Logic:
//   1. If process.env.CLOAK_TIP_SHOWN === '1' → return (already shown this session)
//   2. If !process.stdout.isTTY → return (piped output, not interactive)
//   3. If process.env.CLOAK_SHELL_INTEGRATION === '1' → return (shell integration active)
//   4. Print tip to stderr (so it doesn't interfere with --print-env stdout)
//   5. Set process.env.CLOAK_TIP_SHOWN = '1'
```

**Notes:**
- The shell function emitted by `cloak init` sets `CLOAK_SHELL_INTEGRATION=1`, so the tip is automatically suppressed when integration is active
- The tip goes to stderr, not stdout, to avoid breaking `--print-env` eval
- The env var `CLOAK_TIP_SHOWN` prevents repeated tips within the same shell session

---

### 4.3 `src/lib/validate.js` — Name validation

```js
const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

export function validateAccountName(name)
// Returns: { valid: boolean, error?: string }
// Possible errors:
//   - "Account name is required."
//   - "Account name must start with a letter or number."
//   - "Account name can only contain letters, numbers, hyphens and underscores."
//   - "Account name must be at most 64 characters."
```

---

### 4.4 `src/cli.js` — Entry point

Responsibilities:
- Shebang `#!/usr/bin/env node`
- Call `showTipIfNeeded()` before command execution
- Read version from `package.json`
- Register all 9 commands in commander
- Call `program.parse()`

```js
// Registered commands:
// cloak create [name]              → commands/create.js
// cloak switch <name> [--print-env] → commands/switch.js
// cloak list                        → commands/list.js
// cloak delete <name>               → commands/delete.js
// cloak whoami                      → commands/whoami.js
// cloak rename <old> <new>          → commands/rename.js
// cloak bind <name>                 → commands/bind.js
// cloak unbind                      → commands/unbind.js
// cloak init                        → commands/init.js
```

The `package.json` must specify:
```json
{
  "bin": { "cloak": "./src/cli.js" }
}
```

**Note:** the binary is `cloak`, not `claude`. The `claude` extension happens via shell integration.

---

### 4.5 Commands — Individual contracts

Each command is an `async` function exported as `export async function <name>(args)`.

#### `commands/init.js`

```
Input: shell (optional: bash, zsh, powershell, pwsh)
Output: prints shell integration code to stdout
Effects:
  1. No shell, bash or zsh → POSIX script; powershell or pwsh → PowerShell script;
     anything else → error, exit 1
  2. Emit two shell functions:
     a. cloak() — intercepts `cloak switch` to eval the export in the current shell
     b. claude() — intercepts `claude account` and `claude -a` for syntax sugar
  3. Export CLOAK_SHELL_INTEGRATION=1 to signal that integration is active
```

The emitted shell code:

```bash
export CLOAK_SHELL_INTEGRATION=1

cloak() {
  if [ "$1" = "switch" ] || [ "$1" = "use" ]; then
    shift
    local output
    output=$(command cloak switch --print-env "$@")
    local exit_code=$?
    if [ $exit_code -eq 0 ]; then
      eval "$output"
    fi
  else
    command cloak "$@"
  fi
}

claude() {
  if [ "$1" = "account" ]; then
    local subcmd="$2"
    shift 2
    if [ "$subcmd" = "switch" ] || [ "$subcmd" = "use" ]; then
      local output
      output=$(command cloak switch --print-env "$@")
      local exit_code=$?
      if [ $exit_code -eq 0 ]; then
        eval "$output"
      fi
    else
      command cloak "$subcmd" "$@"
    fi
  elif [ "$1" = "-a" ] && [ -n "$2" ]; then
    local name="$2"
    shift 2
    local output
    output=$(command cloak switch --print-env "$name")
    local exit_code=$?
    if [ $exit_code -eq 0 ]; then
      eval "$output"
      command claude "$@"
    fi
  else
    if [ -f ".cloak" ]; then
      local _bind_name
      _bind_name=$(cat .cloak 2>/dev/null | tr -d '[:space:]')
      if [ -n "$_bind_name" ]; then
        local output
        output=$(command cloak switch --print-env "$_bind_name" 2>/dev/null)
        if [ $? -eq 0 ]; then
          eval "$output"
        fi
      fi
    fi
    if [ -n "$CLAUDE_CONFIG_DIR" ]; then
      command cloak context-bar claude
    fi
    command claude "$@"
  fi
}
```

**Notes:**
- `cloak()` intercepts only `switch`/`use` — all other cloak commands pass through to the binary
- `claude()` intercepts `account` subcommands and `-a` — everything else passes through to the original claude
- The passthrough branch reads `.cloak` file from the current directory before launching — auto-switches if present
- Explicit `-a` overrides `.cloak` (the `-a` branch runs first)
- Both functions use `eval` to set `CLAUDE_CONFIG_DIR` in the parent shell
- The passthrough branch shows which cloak is active before launching claude (message goes to stderr)

#### `commands/create.js`

```
Input: name (string | undefined)
Effects:
  1. If name is undefined → interactive prompt
  2. Validate name
  3. Check for active session (does claudeAuthPath() exist?)
     - If not → error, exit 1
  4. If profileExists(name) → confirmation prompt
  5. Create directory ~/.cloak/profiles/<name>/
  6. Copy claudeAuthPath() → profileAuthPath(name)
  7. Copy claudeSettingsPath() → profileSettingsPath(name) (if it exists)
  8. Display: + Cloak "<name>" created.
```

#### `commands/switch.js`

```
Input: target (string), options (object with flags)
Effects:
  1. Validate name
  2. Check account exists (if not → error, exit 1)
  3. If getActiveProfile() === target → warning, return
  4. If options.printEnv:
     - Print to stdout:
       export CLAUDE_CONFIG_DIR=<profileDir(target)>
       (confirmation sent to stderr separately)
     - Exit 0
     If options.printName (PowerShell):
     - Print only the cloak name to stdout; the shell builds the path itself,
       because PowerShell 5.1 corrupts non-ASCII paths read from stdout
  5. If neither flag is set (no shell integration):
     - Detect the shell: PowerShell → $PROFILE setup, cmd/unknown → error, exit 1
     - Prompt user to choose:
       1. Automatic setup (setupShellIntegration())
       2. Manual instructions
     - If automatic: append to rc file, print reload instructions, execute switch via --print-env
     - If manual: print eval "$(cloak init)" instructions
```

**`--print-env` and `--print-name` flags:** used internally by the shell functions. Not documented to the user.

#### `commands/bind.js`

```
Input: name (string)
Effects:
  1. Validate name
  2. Check profile exists (if not → error, exit 1)
  3. Write name to .cloak file in current working directory
  4. Display: + Bound this directory to cloak "<name>".
```

#### `commands/unbind.js`

```
Input: none
Effects:
  1. Check if .cloak file exists in current directory
  2. If not → error: "No .cloak file in this directory."
  3. Remove .cloak file
  4. Display: + Unbound this directory.
```

#### `src/lib/setup.js` — Automatic shell integration setup

```js
export function getRcFilePath()
// Returns the rc file path based on SHELL env var:
//   /bin/zsh or */zsh → ~/.zshrc
//   everything else   → ~/.bashrc

export function isAlreadyInstalled(rcFilePath)
// Reads the rc file and checks if it contains 'cloak init'
// Returns: boolean

export function installToRcFile(rcFilePath)
// Appends '\neval "$(cloak init)"\n' to the rc file
// Returns: void
// Does NOT install if isAlreadyInstalled() returns true
```

#### `src/lib/setup-powershell.js` — Setup for PowerShell

```js
export function listAncestors(pid)        // → [{ name, command }], nearest first ([] on failure)
export function pickShell(ancestors)      // → 'powershell' | 'pwsh' | 'cmd' | null
export function getPowerShellInfo(shell)  // → { profile, policy }, asked to PowerShell itself
export function isPolicyBlocking(policy)  // → boolean
export function installToProfile(path)
// → 'added' | 'updated' | 'unchanged' | 'manual' | 'malformed'
// Writes only for 'added' and 'updated', after backing up an existing file
```

#### `src/lib/context-bar.js` — Universal context bar

```js
export function renderContextBar(command, columns)
// Reads getActiveProfile() and getAccountEmail()
// Renders: cloak › <command> · <profile> ‹email› ─────
// Falls back to: cloak › <command> ───── (when no profile active)
// Output goes to stderr via process.stderr.write
// Suppressed when !process.stderr.isTTY
// The `command` parameter is the subcommand name (list, switch, whoami, etc.)
```

#### `commands/list.js`

```
Input: none
Effects:
  1. Read listProfileNames()
  2. Read getActiveProfile()
  3. If empty → "No cloaks in your wardrobe yet." + suggest create
  4. Otherwise → display alphabetically sorted list with active marker
Output format:
  > work (active)
    home
    test
```

#### `commands/delete.js`

```
Input: name (string)
Effects:
  1. Validate name
  2. Check account exists (if not → error, exit 1)
  3. If getActiveProfile() === name → error: "Can't discard a cloak you're wearing.", exit 1
  4. Confirmation prompt
  5. Remove directory ~/.cloak/profiles/<name>/ recursively
  6. Display: + Cloak "<name>" discarded.
```

#### `commands/whoami.js`

```
Input: none
Effects:
  1. Read getActiveProfile()
  2. If null → "No cloak. Using default Claude Code config."
  3. Otherwise → display active account name
```

#### `commands/rename.js`

```
Input: oldName (string), newName (string)
Effects:
  1. Validate both names
  2. Check source account exists (if not → error, exit 1)
  3. Check destination name is not taken (if taken → error, exit 1)
  4. Rename directory ~/.cloak/profiles/<old>/ → ~/.cloak/profiles/<new>/
  5. If getActiveProfile() === oldName:
     - Warn: "Run `claude account switch <new>` to update your session."
  6. Display: + Cloak "<old>" renamed to "<new>".
```

---

## 5. Testing strategy

### 5.1 Approach

- All tests use `node:test` and `node:assert/strict`
- Each test file creates a temporary directory via `fs.mkdtempSync`
- `process.env.HOME` is redirected to the temporary directory before dynamic imports
- No test touches real user files
- Tests are organized by module (one file per module)

### 5.2 Isolation

```js
// Pattern for each test file:
import fs from 'fs'
import path from 'path'
import os from 'os'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cloak-test-'))
process.env.HOME = TMP

// Clear CLAUDE_CONFIG_DIR for controlled state
delete process.env.CLAUDE_CONFIG_DIR
```

**Important:** modules in `src/lib/paths.js` must resolve `HOME` at import time. Since `process.env.HOME` is changed before the dynamic import in tests, paths will point to the temporary directory.

### 5.3 TDD implementation order

Each module follows the **Red → Green → Refactor** cycle. The test is written first, fails, then the minimum code is implemented to make it pass.

```
 1. validate.test.js  → validate.js        (foundation — all commands depend on it)
 2. paths.test.js     → paths.js           (path helpers and active account resolution)
 3. create.test.js    → create.js          (accounts must exist to test the rest)
 4. whoami.test.js    → whoami.js          (simplest — validates env var reading)
 5. list.test.js      → list.js           (directory listing)
 6. switch.test.js    → switch.js          (export output)
 7. delete.test.js    → delete.js          (directory removal)
 8. rename.test.js    → rename.js          (directory renaming)
 9. tip.test.js       → tip.js            (first-run shell integration tip)
10. setup.test.js     → setup.js          (automatic shell integration setup)
11. init.test.js      → init.js           (shell code output)
12. prompt.test.js    → inquirer contract  (interactive prompts across commands)
```

### 5.4 Test matrix (180 tests across 19 suites)

The 15 end-to-end PowerShell tests run once per installed version (5.1 and 7), on Windows only.

#### `tests/validate.test.js` — Name validation

| ID | Scenario | Input | Expected |
|----|----------|-------|----------|
| V-01 | Simple valid name | `"work"` | Accepted |
| V-02 | Name with hyphen | `"my-work"` | Accepted |
| V-03 | Name with underscore | `"my_work"` | Accepted |
| V-04 | Name with numbers | `"work2024"` | Accepted |
| V-05 | Name starts with number | `"2work"` | Accepted |
| V-06 | Empty name | `""` | Rejected |
| V-07 | Undefined name | `undefined` | Rejected |
| V-08 | Name starts with hyphen | `"-work"` | Rejected |
| V-09 | Name starts with underscore | `"_work"` | Rejected |
| V-10 | Name with spaces | `"my work"` | Rejected |
| V-11 | Name with path traversal | `"../../etc"` | Rejected |
| V-12 | Name with slash | `"a/b"` | Rejected |
| V-13 | Name with dot | `"a.b"` | Rejected |
| V-14 | Name with 64 characters | `"a".repeat(64)` | Accepted |
| V-15 | Name with 65 characters | `"a".repeat(65)` | Rejected |
| V-16 | Name with special characters | `"work@home"` | Rejected |

#### `tests/paths.test.js` — Path helpers

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| P-01 | profileDir returns correct path | — | `~/.cloak/profiles/<name>/` |
| P-02 | profileExists for existing account | Directory created | `true` |
| P-03 | profileExists for missing account | — | `false` |
| P-04 | listProfileNames with no accounts | Empty directory | `[]` |
| P-05 | listProfileNames with accounts | Directories created | Array with names |
| P-06 | getActiveProfile with valid CLAUDE_CONFIG_DIR | Env var points to account | Account name |
| P-07 | getActiveProfile without CLAUDE_CONFIG_DIR | Env var not set | `null` |
| P-08 | getActiveProfile with external CLAUDE_CONFIG_DIR | Env var points outside ~/.cloak | `null` |
| P-09 | claudeAuthPath without CLAUDE_CONFIG_DIR | Env var not set | `~/.claude.json` |
| P-10 | claudeAuthPath with CLAUDE_CONFIG_DIR | Env var set | `$CLAUDE_CONFIG_DIR/.claude.json` |
| P-11 | ensureProfilesDir creates directory | Directory doesn't exist | Directory created |
| P-12 | getAccountEmail reads email from profile | Profile with valid .claude.json | Email string |
| P-13 | getAccountEmail returns null for missing file | Profile without .claude.json | `null` |
| P-14 | getAccountEmail returns null for invalid JSON | Profile with corrupt .claude.json | `null` |

#### `tests/create.test.js` — Create command

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| C-01 | Create with active session | `~/.claude.json` exists | Directory created with auth copied |
| C-02 | Create without active session | `~/.claude.json` missing | Exit 1, profile not created |
| C-02b | Friendly error message when no session | `~/.claude.json` missing | Stderr contains "No active Claude Code session" |
| C-03 | Create with invalid name | — | Exit 1, profile not created |
| C-03b | Friendly error message for invalid name | — | Stderr contains "Account name" |
| C-04 | Create with settings | `settings.json` exists | Auth + settings copied |
| C-05 | Create without settings | `settings.json` missing | Only auth copied |
| C-06 | Overwrite existing (confirm) | Account exists | Files overwritten |
| C-07 | Overwrite existing (cancel) | Account exists | No changes |
| C-08 | Create with CLAUDE_CONFIG_DIR set | Env var points to another account | Files copied from correct source |

#### `tests/whoami.test.js` — Whoami command

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| W-01 | With active cloak | `CLAUDE_CONFIG_DIR` points to cloak account | Name displayed |
| W-02 | No active cloak | `CLAUDE_CONFIG_DIR` not set | "No cloak" message |
| W-03 | External CLAUDE_CONFIG_DIR | Env var points outside ~/.cloak | "No cloak" message |

#### `tests/list.test.js` — List command

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| L-01 | List with accounts | Two or more accounts | List with active marker |
| L-02 | List with no accounts | No accounts | "No cloaks" message |
| L-03 | Alphabetical order | Accounts created out of order | Sorted list |
| L-04 | Marks active based on CLAUDE_CONFIG_DIR | Env var points to one account | Only that one marked |
| L-05 | None marked as active | Env var not set | No active marker |
| L-06 | Shows email for each account | Profiles with .claude.json | Email shown next to name |
| L-07 | Gracefully handles missing email | Profile without .claude.json | Name shown without email |

#### `tests/switch.test.js` — Switch command

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| S-01 | Switch with --print-env | Account exists | Stdout contains `export CLAUDE_CONFIG_DIR=...` |
| S-02 | Switch to missing account | — | Exit 1 |
| S-02b | Friendly error for missing account | — | Stderr contains "not found" |
| S-03 | Switch to already active account | `CLAUDE_CONFIG_DIR` already points to it | Warning, no export output |
| S-04 | Switch without --print-env, user chooses auto setup | Account exists, no integration | Calls setupShellIntegration |
| S-05 | Output contains correct path | — | Path resolves to `~/.cloak/profiles/<name>` |
| S-06 | Switch without --print-env, user chooses manual | Account exists, no integration | Prints manual instructions |
| S-14 | Switch with --print-name | Account exists | Stdout is only the name |
| S-15 | --print-name when active or missing | — | Stdout is empty |

#### `tests/setup.test.js` — Automatic shell integration setup

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| SE-01 | getRcFilePath returns .bashrc for bash | `SHELL=/bin/bash` | `~/.bashrc` |
| SE-02 | getRcFilePath returns .zshrc for zsh | `SHELL=/bin/zsh` | `~/.zshrc` |
| SE-03 | isAlreadyInstalled returns false for clean file | rc file without cloak init | `false` |
| SE-04 | isAlreadyInstalled returns true when line exists | rc file contains `cloak init` | `true` |
| SE-05 | installToRcFile appends init line | Clean rc file | File now contains `eval "$(cloak init)"` |
| SE-06 | installToRcFile does not duplicate | rc file already has init line | File unchanged |

#### `tests/delete.test.js` — Delete command

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| D-01 | Delete inactive account (confirm) | Account exists, not active | Directory removed |
| D-02 | Delete inactive account (cancel) | — | No changes |
| D-03 | Delete active account | `CLAUDE_CONFIG_DIR` points to it | Exit 1, profile preserved |
| D-03b | Friendly error when deleting active | `CLAUDE_CONFIG_DIR` points to it | Stderr contains "Can't discard a cloak you're wearing" |
| D-04 | Delete missing account | — | Exit 1 |
| D-04b | Friendly error for missing account | — | Stderr contains "not found" |
| D-05 | Delete removes entire directory | Account with auth + settings + more | Everything removed |

#### `tests/rename.test.js` — Rename command

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| R-01 | Rename inactive account | Account exists, new name free | Directory renamed |
| R-02 | Rename active account | `CLAUDE_CONFIG_DIR` points to it | Directory renamed + warning |
| R-03 | Destination name taken | — | Exit 1, both profiles preserved |
| R-03b | Friendly error when destination exists | — | Stderr contains "already in use" |
| R-04 | Source account missing | — | Exit 1 |
| R-05 | Invalid destination name | — | Exit 1, source preserved |
| R-06 | Rename preserves content | Account with multiple files | All files present in new directory |

#### `tests/tip.test.js` — First-run shell integration tip

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| T-01 | Shows tip when shell integration is not active | `CLOAK_SHELL_INTEGRATION` not set, TTY | Tip printed to stderr |
| T-02 | Suppressed when shell integration is active | `CLOAK_SHELL_INTEGRATION=1` | No tip |
| T-03 | Suppressed when already shown this session | `CLOAK_TIP_SHOWN=1` | No tip |
| T-04 | Suppressed when not a TTY | `stdout.isTTY` is false | No tip |
| T-05 | Sets CLOAK_TIP_SHOWN after showing | — | `process.env.CLOAK_TIP_SHOWN === '1'` |
| T-06 | Tip contains setup command | — | Stderr includes `eval "$(cloak init)"` |
| T-07 | Tip on native Windows | win32, no `$SHELL` | Mentions PowerShell, not `.bashrc` |

#### `tests/init.test.js` — Shell integration

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| I-01 | Output contains `cloak()` shell function | — | Stdout contains `cloak()` |
| I-02 | Output contains `claude()` shell function | — | Stdout contains `claude()` |
| I-03 | `cloak()` intercepts switch/use with eval | — | `cloak()` function contains `switch`, `use`, `eval`, `--print-env` |
| I-04 | `cloak()` delegates other commands to binary | — | `cloak()` function contains `command cloak "$@"` |
| I-05 | `claude()` `-a` evals switch then calls claude | — | `-a` branch contains `eval` before `command claude` |
| I-06 | `claude()` delegates other commands | — | Contains `command claude "$@"` |
| I-07 | Sets CLOAK_SHELL_INTEGRATION env var | — | Stdout contains `export CLOAK_SHELL_INTEGRATION=1` |
| I-08 | `claude account switch` does NOT call `command claude` | — | The `account switch` branch does not contain `command claude` after eval |
| I-09 | Passthrough calls context-bar before claude | — | Else branch contains `command cloak context-bar claude` before `command claude` |
| I-10 | Context-bar output goes to stderr | — | Else branch contains `>&2` on the context-bar line |
| I-11 | `-a` branch calls context-bar before claude | — | `-a` branch contains `command cloak context-bar claude` before `command claude` |
| I-12 | `-a` context-bar goes to stderr | — | `-a` branch context-bar line contains `>&2` |
| I-13 | Passthrough reads `.cloak` file | — | Else branch contains `cat .cloak` or reads `.cloak` file |
| I-14 | `.cloak` auto-switch happens before context-bar | — | `.cloak` read comes before `context-bar` in else branch |

#### `tests/init-powershell.test.js` — PowerShell script

| ID | Scenario |
|----|----------|
| IP-01 | No shell, bash and zsh return the unchanged POSIX script |
| IP-02 | Powershell and pwsh return the same PowerShell script |
| IP-03 | Unknown shell returns null |
| IP-04 | Script is pure ASCII so console code pages cannot corrupt it |
| IP-05 | Script asks for the name, never for a path |

#### `tests/setup-powershell.test.js` — PowerShell setup

| ID | Scenario |
|----|----------|
| SP-01 | $SHELL or a non-Windows platform always means posix |
| SP-02 | Windows without $SHELL inspects the parent processes |
| SP-03 | Picks the nearest shell, looking through shims |
| SP-04 | Child env drops inherited PowerShell state, whatever its case |
| SP-05 | Only Restricted and AllSigned block the profile |
| SP-06 | Creates the folder and file when missing |
| SP-07 | Block has start and end separators around the init line |
| SP-08 | Empty profile gets just the block |
| SP-09 | Appends after existing content and backs it up |
| SP-10 | Keeps LF line endings |
| SP-11 | Reinstall changes nothing and writes no backup |
| SP-12 | Outdated block is replaced in place, the rest is untouched |
| SP-13 | Missing, reversed or repeated separators are never modified |
| SP-14 | A hand-written init line counts as installed, a commented one does not |
| SP-15 | Preserves the encoding of existing profiles |
| SP-16 | Auto setup writes the profile and never a .bashrc |
| SP-17 | Manual setup shows the block and writes nothing |
| SP-18 | A blocking policy stops the setup and explains why |
| SP-19 | Cmd is reported as unsupported and writes nothing |
| SP-20 | Malformed block is reported with exit code 1 |

#### `tests/powershell.test.js` — PowerShell end to end

| ID | Scenario |
|----|----------|
| PS-01 | The whole session runs without errors |
| PS-02 | No cloak means the default config |
| PS-03 | Switch sets the right directory under an accented home |
| PS-04 | Switching to the active cloak keeps it |
| PS-05 | A missing cloak returns 1 and changes nothing |
| PS-06 | -a switches, forwards arguments and keeps the exit code |
| PS-07 | -a with a missing cloak does not launch claude |
| PS-08 | Claude account routes to cloak |
| PS-09 | -- survives |
| PS-10 | Comma lists and numbers arrive as typed |
| PS-11 | Array variables and splatting expand to separate arguments |
| PS-12 | Piped input reaches claude as UTF-8 without a BOM |
| PS-13 | A bound directory switches on launch |
| PS-14 | Reports its profile path and execution policy |
| PS-15 | Is recognised as the parent shell |

#### `tests/bind.test.js` — Bind/unbind commands

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| BI-01 | bind creates .cloak file | Profile exists | `.cloak` file created with profile name |
| BI-02 | bind fails for non-existent profile | — | Error, exit 1 |
| BI-03 | bind fails for invalid name | — | Error, exit 1 |
| BI-04 | unbind removes .cloak file | `.cloak` exists | File removed |
| BI-05 | unbind fails when no .cloak file | — | Error message |
| BI-06 | .cloak file contains only the profile name | After bind | File content is just the name, no whitespace |

#### `tests/context-bar.test.js` — Context bar

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| CB-01 | Renders with command, profile and email | Active profile with email | Contains `cloak ›`, command, profile, `‹email›` |
| CB-02 | Suppressed when not a TTY | `stderr.isTTY = false` | Empty output |
| CB-03 | Bar fills to terminal width | `columns = 80` | Line length is 80 chars |
| CB-04 | Shows only command when no profile active | No `CLAUDE_CONFIG_DIR` | Contains command, no profile |
| CB-05 | Gracefully handles missing email | Profile without .claude.json | Shows profile without email |

#### `tests/prompt.test.js` — Interactive prompts (inquirer contract)

Every other suite bypasses prompts by passing `options.confirm`, so nothing exercised `inquirer` until an upgrade from 10.2.2 to 12.11.1 shipped with zero coverage. These tests replace `inquirer.prompt` with a recorder — the module itself is never stubbed — and assert the descriptors each command builds, plus the branches taken from the answer. P-01 guards the dependency contract directly.

| ID | Scenario | Precondition | Expected |
|----|----------|-------------|----------|
| P-01 | inquirer registers every prompt type cloak uses | Installed inquirer | `input`, `confirm` and `list` present in the registry |
| P-02 | create with no name asks for one | No name argument | `input` prompt named `accountName`, answer creates the profile |
| P-03 | create trims whitespace around the answer | Answer `"  spaced  "` | Profile `spaced` created |
| P-04 | create validate accepts a valid name | Captured descriptor | `validate("work")` returns `true` |
| P-05 | create validate rejects an invalid name | Captured descriptor | `validate("../escape")` returns a non-empty string |
| P-06 | create asks before overwriting | Profile exists, no `confirm` | `confirm` prompt with `default: false` |
| P-07 | delete asks for confirmation | Profile exists, no `confirm` | `confirm` prompt with `default: false`; answering no keeps it |
| P-08 | delete proceeds when answered yes | Profile exists | Directory removed |
| P-09 | rename asks for confirmation | Profile exists, no `confirm` | `confirm` prompt with `default: true`; rename applied |
| P-10 | rename aborts when answered no | Profile exists | Old name kept, new name absent |
| P-11 | switch without shell integration offers setup choices | No `printEnv` | `list` prompt with choices `auto` and `manual` |

---

## 6. package.json

```json
{
  "name": "@synth1s/cloak",
  "version": "2.2.0",
  "description": "Cloak your Claude. Switch identities in seconds.",
  "type": "module",
  "bin": {
    "cloak": "./src/cli.js"
  },
  "scripts": {
    "test": "node --test tests/"
  },
  "keywords": [
    "claude",
    "claude-code",
    "anthropic",
    "account",
    "profile",
    "cli",
    "switch",
    "multi-account",
    "cloak"
  ],
  "author": "synth1s",
  "license": "MIT",
  "dependencies": {
    "chalk": "^5.3.0",
    "commander": "^14.0.3",
    "inquirer": "^12.11.1"
  },
  "engines": {
    "node": ">=20.0.0"
  },
  "repository": {
    "type": "git",
    "url": "https://github.com/synth1s/cloak.git"
  },
  "homepage": "https://github.com/synth1s/cloak#readme",
  "bugs": {
    "url": "https://github.com/synth1s/cloak/issues"
  }
}
```

---

## 7. Data flow

```
┌──────────────────────────────────────────────────────────┐
│  Shell (bash/zsh)                                        │
│                                                          │
│  claude()  ← function injected by eval "$(cloak init)"   │
│    │                                                     │
│    ├─ "claude account ..."  → command cloak <args>       │
│    ├─ "claude -a <name>"    → eval switch + command claude│
│    └─ "claude ..."          → command claude <args>      │
└──────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────┐     ┌──────────┐     ┌──────────────┐
│  cli.js     │────▶│ commands │────▶│  lib/paths   │
│  (cloak)    │     │          │     │  lib/validate│
└─────────────┘     └──────────┘     └──────────────┘
                         │
                         ▼
              ┌────────────────────┐
              │  File system       │
              │                    │
              │  ~/.cloak/profiles/│
              └────────────────────┘
                         │
                         ▼
              ┌────────────────────┐
              │  CLAUDE_CONFIG_DIR │
              │  (env var)         │
              └────────────────────┘
                         │
                         ▼
              ┌────────────────────┐
              │  Claude Code       │
              │                    │
              │  Reads config from │
              │  $CLAUDE_CONFIG_DIR│
              └────────────────────┘
```

- **Shell function `claude()`** → intercepts `account` and `-a`, delegates the rest
- **`cloak` binary** → real entry point, registers commands in commander
- `commands/` → logic for each operation, uses `lib/` for I/O and validation
- `lib/paths.js` → single point that knows system paths
- `lib/validate.js` → pure name validation, no I/O
- `CLAUDE_CONFIG_DIR` → environment variable that Claude Code reads to locate its files

No command touches `~/.claude.json` directly (except `create`, which reads it as a source). Interaction with Claude Code is indirect, via `CLAUDE_CONFIG_DIR`.

---

## 8. References

- [Claude Code Environment Variables Reference](https://code.claude.com/docs/en/env-vars) — official documentation for `CLAUDE_CONFIG_DIR`
- [Claude Code Settings](https://code.claude.com/docs/en/settings) — configuration file locations
- [Issue #261](https://github.com/anthropics/claude-code/issues/261) — Anthropic team confirmation of multi-account use via env var
- [Issue #3833](https://github.com/anthropics/claude-code/issues/3833) — details on which files `CLAUDE_CONFIG_DIR` relocates
- [Issue #18435](https://github.com/anthropics/claude-code/issues/18435) — community demand for multi-account support (181 upvotes)
- [Issue #25762](https://github.com/anthropics/claude-code/issues/25762) — request for config directory configuration (7+ duplicates)
- [Issue #4739](https://github.com/anthropics/claude-code/issues/4739) — limitation: IDE integration may not respect `CLAUDE_CONFIG_DIR`
- [node:test](https://nodejs.org/docs/latest-v18.x/api/test.html) — Node.js built-in test runner documentation
