#!/usr/bin/env node
'use strict';
// Universal wrapper: make Pixel Screen "think" while ANY agent command runs, and
// "hop + chime" when it finishes. Works with Codex, Aider, or any CLI.
//
//   node bin/comnyang-agent.js codex "refactor this file"
//   node bin/comnyang-agent.js aider
//
// Env: COMNYANG_PORT (default 7842)

const http = require('http');
const { spawn } = require('child_process');

const PORT = process.env.COMNYANG_PORT || 7842;
function ping(route) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/${route}`, (r) => { r.resume(); resolve(); });
    req.on('error', () => resolve());
    req.setTimeout(800, () => { req.destroy(); resolve(); });
  });
}

(async () => {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error('usage: comnyang-agent <command> [args...]');
    process.exit(1);
  }
  const cmdName = args[0].toLowerCase();
  await ping(`thinking?assistant=${cmdName}`);
  const child = spawn(args[0], args.slice(1), { stdio: 'inherit', shell: true });
  const finish = async (code) => { await ping(`done?assistant=${cmdName}`); process.exit(code == null ? 0 : code); };
  child.on('exit', finish);
  child.on('error', async () => { await ping(`idle?assistant=${cmdName}`); process.exit(1); });
})();
