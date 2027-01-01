// Heritage. Client-side owner setup for the hosted archive connector.
// AGPL-3.0-only.
import { randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, fchmodSync, fstatSync, fsyncSync, linkSync,
  lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync,
  writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const max = 4096;
const folder = '.heritage-mcp';
const name = 'connector.json';
const invalid = 'Invalid connector JSON. Paste the complete HTTPS connector object from ./heritage archive setup. No file was changed.';

class SafeError extends Error {}
const fail = message => { throw new SafeError(message); };
const mine = stat => stat.uid === process.getuid();
const privateMode = stat => (stat.mode & 0o077) === 0;
const privateDir = stat => stat.isDirectory() && mine(stat) && privateMode(stat);
const privateFile = stat => stat.isFile() && mine(stat) && stat.nlink === 1 && privateMode(stat);

export function parseConnector(input) {
  try {
    if (typeof input !== 'string' || !input.length || input.length > max) throw Error();
    const value = JSON.parse(input);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    const keys = Object.keys(value);
    if (keys.length !== 3 || keys.some(key => !['origin', 'treeId', 'token'].includes(key))) throw Error();
    const { origin, treeId, token } = value;
    if (typeof origin !== 'string' || typeof treeId !== 'string' || typeof token !== 'string') throw Error();
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin) throw Error();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(treeId)) throw Error();
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error();
    if (Buffer.byteLength(JSON.stringify({ origin, treeId, token })) > max) throw Error();
    return { origin, treeId, token };
  } catch {
    return fail(invalid);
  }
}

function ensureFolder(home) {
  if (typeof home !== 'string' || !home.startsWith('/')) fail('Cannot find the owner home directory. No file was changed.');
  const dir = join(home, folder);
  let stat = lstatSync(dir, { throwIfNoEntry: false });
  let created = false;
  if (!stat) {
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch {
      fail('Could not create the private ~/.heritage-mcp folder. No file was changed.');
    }
    created = true;
    stat = lstatSync(dir, { throwIfNoEntry: false });
  }
  if (!stat || !privateDir(stat)) fail('~/.heritage-mcp must be a private owner-only folder. No file was changed.');
  if (created) {
    try { chmodSync(dir, 0o700); } catch { fail('Could not secure the ~/.heritage-mcp folder. No file was changed.'); }
  }
  return dir;
}

function inspectTarget(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!privateFile(stat) || stat.size > max) {
    fail('The existing connector path is not a private owner-only regular file. No file was changed.');
  }
  return stat;
}

function syncFolder(dir) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function writeConnector(dir, file, config, existing) {
  const bytes = Buffer.from(JSON.stringify(config));
  const temp = join(dir, '.' + randomUUID() + '.tmp');
  let saved = false;
  try {
    const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || !mine(stat) || stat.nlink !== 1) throw Error();
      fchmodSync(fd, 0o600);
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const check = lstatSync(temp, { throwIfNoEntry: false });
    if (!check || !privateFile(check) || check.size !== bytes.length || !readFileSync(temp).equals(bytes)) throw Error();
    if (existing) {
      const now = lstatSync(file, { throwIfNoEntry: false });
      if (!now || !privateFile(now) || now.ino !== existing.ino || now.dev !== existing.dev) {
        fail('The existing connector file changed. Nothing was replaced.');
      }
      renameSync(temp, file);
    } else {
      linkSync(temp, file); // Atomic exclusive publication; never replaces an existing entry.
      unlinkSync(temp);
    }
    saved = true;
    syncFolder(dir);
  } catch (error) {
    if (error instanceof SafeError) throw error;
    fail(saved ? 'Saved the connector but could not confirm the folder update. Check ~/.heritage-mcp.' :
      existing ? 'Could not replace the connector file. Check ~/.heritage-mcp permissions and try again.' :
      'Could not save the connector file. Check ~/.heritage-mcp permissions and try again.');
  } finally {
    try { unlinkSync(temp); } catch {}
  }
}

function readRaw(input, output, prompt, { echo = false, complete } = {}) {
  return new Promise((resolve, reject) => {
    if (!input.isTTY || typeof input.setRawMode !== 'function' || !output.isTTY) {
      reject(new SafeError('Use a private interactive terminal to run node mcp/connect.mjs.'));
      return;
    }
    let data = '';
    let done = false;
    const wasRaw = Boolean(input.isRaw);
    try {
      input.setRawMode(true);
    } catch {
      reject(new SafeError('Use a private interactive terminal to run node mcp/connect.mjs.'));
      return;
    }
    const cleanup = () => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onError);
      try { input.setRawMode(wasRaw); } catch {}
      input.pause();
    };
    const finish = (error, leftover = '') => {
      if (done) return;
      done = true;
      cleanup();
      output.write('\n');
      if (error) reject(error);
      else resolve({ text: data, leftover });
    };
    const consume = chunk => {
      for (let index = 0; index < chunk.length; index += 1) {
        const char = chunk[index];
        if (char === '\x03') { finish(new SafeError('Cancelled. No file was changed.')); return; }
        if (char === '\x04') { finish(null, chunk.slice(index + 1)); return; }
        if (echo) {
          if (char === '\r' || char === '\n') { finish(null, chunk.slice(index + 1)); return; }
          if (char === '\x7f' || char === '\b') {
            if (data) { data = data.slice(0, -1); output.write('\b \b'); }
            continue;
          }
          if (char < ' ') continue;
          data += char;
          output.write(char);
          if (data.length > max) { finish(new SafeError(invalid)); return; }
          continue;
        }
        if (char === '\x7f' || char === '\b') { data = data.slice(0, -1); continue; }
        data += char === '\r' ? '\n' : char;
        if (data.length > max) { finish(new SafeError(invalid)); return; }
        if (complete && complete(data)) { finish(null, chunk.slice(index + 1)); return; }
      }
    };
    function onData(chunk) { consume(String(chunk)); }
    function onEnd() { finish(null); }
    function onError() { finish(new SafeError('Could not read the private terminal. No file was changed.')); }
    output.write(prompt);
    input.on('data', onData);
    input.on('end', onEnd);
    input.on('error', onError);
    input.resume();
  });
}

export async function connect({ input = process.stdin, output = process.stdout, home = homedir() } = {}) {
  try {
    if (!input.isTTY || !output.isTTY) fail('Use a private interactive terminal to run node mcp/connect.mjs.');
    const secret = await readRaw(input, output, 'Paste private connector JSON (input hidden; Ctrl+C cancels): ', {
      complete: text => text.endsWith('}'),
    });
    if (secret.leftover.trim()) fail(invalid);
    const config = parseConnector(secret.text);
    const dir = ensureFolder(home);
    const file = join(dir, name);
    const existing = inspectTarget(file);
    if (existing) {
      const answer = await readRaw(input, output, 'Existing connector found. Type REPLACE to overwrite: ', {
        echo: true,
      });
      if (answer.text.trim() !== 'REPLACE') fail('Replacement not confirmed. The existing connector was not changed.');
    }
    writeConnector(dir, file, config, existing);
    output.write('Saved. Clear your clipboard. Restart the connector, then tell your agent: “Connected. Check access only.”\n' +
      'For manual client setup: node mcp/config.mjs --hosted\n');
  } catch (error) {
    if (error instanceof SafeError) throw error;
    fail('Could not complete connector setup. Check ~/.heritage-mcp and try again.');
  }
}

const invoked = (() => {
  try { return process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})();

if (invoked) {
  if (process.argv.length !== 2) {
    console.error('Run node mcp/connect.mjs with no arguments in a private terminal.');
    process.exitCode = 1;
  } else {
    connect().catch(error => {
      console.error(error instanceof SafeError ? error.message :
        'Could not complete connector setup. Check ~/.heritage-mcp and try again.');
      process.exitCode = 1;
    });
  }
}
