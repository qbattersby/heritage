// Print a client entry only. This command never alters host settings.
import { fileURLToPath } from 'node:url';
import { openWorkspace } from './storage.mjs';

const args = process.argv.slice(2);
const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
try {
  let name = 'heirloom-demo';
  if (args.length === 2 && args[0] === '--workspace') {
    const workspace = openWorkspace(args[1], { readOnly: true });
    try {
      workspace.read();
      name = 'heirloom-editor';
    } finally {
      workspace.close();
    }
  } else if (args.length) throw Error();
  else args.push('--demo');
  console.log(JSON.stringify({ mcpServers: {
    [name]: { command: process.execPath, args: [server, ...args] },
  } }, null, 2));
} catch {
  console.error('Use no arguments for the demo, or --workspace with an existing absolute working directory.');
  process.exitCode = 1;
}
