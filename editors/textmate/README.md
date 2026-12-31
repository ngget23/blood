# Blood for VS Code

Syntax highlighting, bracket and comment rules, and the `blood lsp` language server for the Blood programming language.

Works in VS Code, Cursor, Windsurf, and VSCodium.

## Features

- TextMate syntax highlighting for `.blood` files (keywords, contextual concurrency expressions, raw identifiers, scalars, nested `${...}` interpolation, line-aligned `"""` block strings, `r"..."`/`r#"..."#` raw strings, `b"..."`/`c"..."` literals, `0b`/`0o`/`0x` integer literals, attributes, and `//`/`///` comments).
- Auto-closing brackets and quotes, `//` line-comment toggling, and brace indentation rules.
- Breakpoints in `.blood` files, for a debugger extension ([setup](#debug-a-program)).
- Errors while you type, completion, hover, go to definition, find references, rename, outline, workspace symbols and folding, from the [language server](#language-server).

## Install

You need VS Code 1.91 or newer, or an editor built on it. Both ways need Node.js with npm, and start in the root folder of a checkout of this repository.

### Package and install a `.vsix`

```sh
cd editors/textmate
npm ci
npx @vscode/vsce package
code --install-extension blood-0.2.0.vsix
```

`npm ci` installs `vscode-languageclient`, at the version in `package-lock.json`, and `vsce` puts it into the `.vsix`. Don't pass `--no-dependencies`: without the client, the language server can't start.

Substitute `cursor`, `windsurf`, or `codium` for `code` as needed.

### Local symlink (development)

Start VS Code first. It only notices a new link in this folder while it's running.

```sh
(cd editors/textmate && npm ci)
ln -s "$(pwd)/editors/textmate" ~/.vscode/extensions/blood
```

Reload the editor window after creating the symlink.

### Using the grammar elsewhere (Shiki, etc.)

`blood.tmLanguage.json` is a standalone TextMate grammar with scope `source.blood` and can be loaded directly into Shiki or any compatible highlighter. For Sublime Text (which reads XML plist `.tmLanguage` files instead of JSON), see [`editors/sublime/`](../sublime/README.md).

## Language server

[Install Blood](https://github.com/anomalyco/blood#get-started), then open a `.blood` file. The extension starts `blood lsp` with the `blood` on your `PATH`, or else the one in `~/.blood/bin`. If it finds neither, it says so once and you keep the highlighting.

| Setting | Default | What it does |
| --- | --- | --- |
| `blood.server.enabled` | `true` | Starts the language server |
| `blood.server.path` | `blood` | The program to start: a name on your `PATH`, or an absolute path (`~/` works) |
| `blood.trace.server` | `off` | `messages` or `verbose` writes the traffic with the server to the output |

**Blood: Restart Language Server** and **Blood: Show Language Server Output** are in the Command Palette. Restart it after you install or update Blood.

A project can set `blood.server.path` in its `.vscode/settings.json`, so the server only starts in a [workspace you trust](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust). Highlighting works in any workspace.

The server checks one package or workspace at a time: the one around the file you're in. If you have files from two of them open, you see the errors of the one you edited last. Go to definition doesn't open the standard library yet.

Completion, find references and rename need a `blood` whose `blood lsp` has them; 0.0.28 doesn't. They have limits:

- **Completion** after a dot stays empty when the server can't work out the type. If you open a project whose code has a syntax error or an unknown name, your own names and types are missing until the code has been valid once.
- **Find references** covers names in the whole workspace, but `value.method()` calls only in open files.
- **Rename** works for local variables and parameters. It refuses anything else, because a use it missed would break the program.

## Debug a program

This extension lets you set breakpoints in `.blood` files. To run a program and stop at them in VS Code, also install [CodeLLDB](https://github.com/vadimcn/codelldb):

```sh
code --install-extension vadimcn.vscode-lldb
```

Open the folder that holds your program's `package.blood` and add two files to it. `.vscode/tasks.json` builds the program with its symbols:

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "blood build",
      "type": "process",
      "command": "blood",
      "args": ["build", "--dev", "--symbols"],
      "problemMatcher": []
    }
  ]
}
```

`.vscode/launch.json` starts it. Replace `hello` with the name of the file that `blood build` writes:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Debug",
      "type": "lldb",
      "request": "launch",
      "program": "${workspaceFolder}/hello",
      "args": [],
      "preLaunchTask": "blood build"
    }
  ]
}
```

Click to the left of a line number to set a breakpoint, then press F5. F11 steps into a function, F10 goes to the next line, and Shift+F11 returns to the caller.

Keep `--dev`. A release build merges small functions into their callers, so there may be nothing to step into.

The debugger can't show everything yet:

| In the program | In the debugger |
| --- | --- |
| Number, `bool` | Its value |
| Array, struct | Its items or fields |
| Slice, `Vec`, `Map` | Internal fields such as the length, but no list of items |
| `str`, tuple, enum (also `Option` and `Result`), `std.Box` | `<not available>` |
| Some variables, such as a loop variable over structs | Missing from the list |

In a `--dev` build, `dbg("$x")` prints `x` with the file and line, and you can still use `x` afterwards. It works for every type that has `std.Show`. `@derive(std.Show)` adds it to a struct or enum of your own.

Tested with Blood 0.0.22, VS Code 1.151 and CodeLLDB 1.12.3 on Linux x64, in a `--dev` build. On a Mac with Apple silicon, CodeLLDB's debugger passed the same steps without VS Code. It doesn't work on Windows yet, because `--symbols` writes no source lines there.

## License

MIT — see [LICENSE](./LICENSE).
