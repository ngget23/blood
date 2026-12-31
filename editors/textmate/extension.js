// Starts `blood lsp` for `.blood` files. Highlighting comes from package.json and needs none of this.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const vscode = require("vscode");
const { CloseAction, LanguageClient, State } = require("vscode-languageclient/node");

const INSTALL_URL = "https://github.com/anomalyco/blood#get-started";
const DEFAULT_COMMAND = "blood";
const START_GRACE_MS = 2000;

let output;
let session;
let queue = Promise.resolve();

function activate(context) {
  output = vscode.window.createOutputChannel("Blood", { log: true });
  context.subscriptions.push(
    output,
    vscode.commands.registerCommand("blood.restartServer", () => restart(true)),
    vscode.commands.registerCommand("blood.showServerOutput", () => output.show()),
    vscode.workspace.onDidGrantWorkspaceTrust(() => restart(false)),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("blood.server")) restart(false);
    }),
  );
  restart(false);
}

function deactivate() {
  return enqueue(stop);
}

/** Runs starts and stops one after another, so two servers never overlap. */
function enqueue(step) {
  queue = queue.then(step).catch((error) => output.error(error));
  return queue;
}

/** Applies the current trust and settings. `asked` is true when the user ran the command. */
function restart(asked) {
  return enqueue(async () => {
    await stop();
    const idle = whyIdle();
    if (idle) {
      output.info(idle);
      if (asked) vscode.window.showInformationMessage(idle);
      return;
    }
    const setting = settings().get("server.path", DEFAULT_COMMAND).trim() || DEFAULT_COMMAND;
    const command = findServer(setting);
    if (command) start(command);
    else reportMissing(setting);
  });
}

function settings() {
  return vscode.workspace.getConfiguration("blood");
}

function whyIdle() {
  if (!vscode.workspace.isTrusted) return "The Blood language server doesn't start until you trust this workspace.";
  if (!settings().get("server.enabled", true)) return "The Blood language server is off: blood.server.enabled is false.";
  return undefined;
}

/**
 * Returns the absolute path of the server, or undefined. Resolving it here, and never against the
 * open folder, keeps the operating system from picking up a `blood` that a project contains.
 */
function findServer(setting) {
  if (setting.startsWith("~/")) return executable(path.join(os.homedir(), setting.slice(2)));
  if (path.isAbsolute(setting)) return executable(setting);
  if (/[\\/]/.test(setting)) return undefined;
  const dirs = (process.env.PATH || "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));
  // An editor started from the desktop often doesn't get the PATH that the shell sets up.
  if (setting === DEFAULT_COMMAND) dirs.push(path.join(os.homedir(), ".blood", "bin"));
  for (const dir of dirs) {
    const found = executable(path.join(dir, setting));
    if (found) return found;
  }
  return undefined;
}

function executable(file) {
  const full = process.platform === "win32" && !path.extname(file) ? `${file}.exe` : file;
  try {
    fs.accessSync(full, fs.constants.X_OK);
    return fs.statSync(full).isFile() ? full : undefined;
  } catch {
    return undefined;
  }
}

async function reportMissing(setting) {
  const reason = setting === DEFAULT_COMMAND
    ? "`blood` isn't on your PATH or in ~/.blood/bin"
    : `blood.server.path is "${setting}", which isn't a program on your PATH or an absolute path to one`;
  const message = `Can't start the Blood language server: ${reason}. Highlighting still works.`;
  output.error(message);
  const choice = await vscode.window.showErrorMessage(message, "Install Blood", "Open Settings");
  if (choice === "Install Blood") await vscode.env.openExternal(vscode.Uri.parse(INSTALL_URL));
  if (choice === "Open Settings") await vscode.commands.executeCommand("workbench.action.openSettings", "blood.server");
}

/**
 * Sends no workspace root. `blood lsp` then finds the package around the file you're in, which also
 * works for a single file, several folders, and a folder that only holds packages.
 */
class BloodClient extends LanguageClient {
  // True until the server first runs, and again once we stop it. The client would show up to three
  // notifications for one failed start, so those errors go to the output and `start` shows one.
  quiet = true;

  error(message, data, showNotification) {
    super.error(message, data, this.quiet ? false : showNotification);
  }

  fillInitializeParams(params) {
    super.fillInitializeParams(params);
    params.rootPath = null;
    params.rootUri = null;
    params.workspaceFolders = null;
  }
}

function start(command) {
  output.info(`Starting ${command} lsp`);
  const trace = traceChannel();
  let fallback;
  const client = new BloodClient(
    "blood",
    "Blood",
    { command, args: ["lsp"], options: { cwd: serverDir() } },
    {
      documentSelector: [{ scheme: "file", language: "blood" }],
      outputChannel: output,
      traceOutputChannel: trace.channel,
      // Without this, the client also shows a failed start itself.
      initializationFailedHandler: () => false,
      errorHandler: {
        error: (...args) => fallback.error(...args),
        // Restart after a crash, but not a program that never spoke the protocol.
        closed: () => client.quiet
          ? { action: CloseAction.DoNotRestart, handled: true }
          : fallback.closed(),
      },
    },
  );
  fallback = client.createDefaultErrorHandler();
  client.onDidChangeState((event) => {
    if (event.newState === State.Running) client.quiet = false;
  });
  const current = { client, trace };
  current.started = client.start().catch(() => {
    if (session === current) reportFailed(command);
  });
  session = current;
}

async function reportFailed(command) {
  const message = `The Blood language server didn't start: ${command} lsp failed. Highlighting still works.`;
  if (await vscode.window.showErrorMessage(message, "Show Output")) output.show();
}

async function stop() {
  const old = session;
  session = undefined;
  if (!old) return;
  old.client.quiet = true;
  // The client refuses to stop while it starts, and a hung server never finishes starting.
  await Promise.race([old.started, new Promise((done) => setTimeout(done, START_GRACE_MS))]);
  try {
    if (old.client.needsStop()) await old.client.stop();
  } catch (error) {
    output.warn(error);
  } finally {
    old.trace.dispose();
  }
}

/** `blood` picks the toolchain that the project around its working directory pins. */
function serverDir() {
  const active = vscode.window.activeTextEditor?.document;
  const doc = [active, ...vscode.workspace.textDocuments]
    .find((item) => item?.languageId === "blood" && item.uri.scheme === "file");
  if (doc) return path.dirname(doc.uri.fsPath);
  const folder = vscode.workspace.workspaceFolders?.find((item) => item.uri.scheme === "file");
  return folder ? folder.uri.fsPath : os.homedir();
}

/**
 * The client traces only while its trace channel is at log level Trace, whatever `blood.trace.server`
 * says. This channel takes its level from the setting and writes to the "Blood" output.
 */
function traceChannel() {
  const level = () => settings().get("trace.server", "off") === "off" ? vscode.LogLevel.Off : vscode.LogLevel.Trace;
  const changed = new vscode.EventEmitter();
  const watch = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("blood.trace.server")) changed.fire(level());
  });
  return {
    channel: {
      get logLevel() { return level(); },
      onDidChangeLogLevel: changed.event,
      trace: (message) => output.info(message),
    },
    dispose() {
      watch.dispose();
      changed.dispose();
    },
  };
}

module.exports = { activate, deactivate };
