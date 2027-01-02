// Print a client entry only. This command never alters host settings.
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openWorkspace } from './storage.mjs';

const args = process.argv.slice(2);
let server = fileURLToPath(new URL('./server.mjs', import.meta.url));
try {
  let name = 'heritage-demo';
  if (args.length === 1 && args[0] === '--hosted') {
    // Safe for a setup agent: build the entry without opening the private file.
    name = 'heritage-hosted-archive';
    server = fileURLToPath(new URL('./hosted.mjs', import.meta.url));
    args[0] = join(homedir(), '.heritage-mcp', 'connector.json');
  } else if (args.length === 2 && args[0] === '--workspace') {
    const workspace = openWorkspace(args[1], { readOnly: true });
    try {
      workspace.read();
      name = 'heritage-editor';
    } finally {
      workspace.close();
    }
  } else if (args.length) throw Error();
  else args.push('--demo');
  console.log(JSON.stringify({ mcpServers: {
    [name]: { command: process.execPath, args: [server, ...args] },
  } }, null, 2));
} catch {
  console.error('Use no arguments for the demo, --hosted for the archive connector, or --workspace with an existing absolute working directory.');
  process.exitCode = 1;
}
