#!/usr/bin/env node
'use strict';
// Install Claude Code hooks so Pixel Screen reacts automatically:
//   UserPromptSubmit -> /thinking   (companion concentrates while Claude works)
//   Stop / SubagentStop -> /done     (companion hops + chimes when Claude finishes)
//
//   node bin/connect-claude.js            # install (global ~/.claude/settings.json)
//   node bin/connect-claude.js --project  # install into ./.claude/settings.json
//   node bin/connect-claude.js --remove   # remove Pixel Screen hooks
//   COMNYANG_PORT=7842 node bin/connect-claude.js

const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.COMNYANG_PORT || 7842;
const project = process.argv.includes('--project');
const remove = process.argv.includes('--remove');
const file = project
  ? path.join(process.cwd(), '.claude', 'settings.json')
  : path.join(os.homedir(), '.claude', 'settings.json');

function cmd(route) {
  return `node -e "require('http').get('http://127.0.0.1:${PORT}/${route}?assistant=claudecode',r=>r.resume()).on('error',()=>{}) /*comnyang-cat*/"`;
}

let s = {};
try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { s = {}; }
if (!s.hooks || typeof s.hooks !== 'object') s.hooks = {};

function clean(ev) {
  const g = Array.isArray(s.hooks[ev]) ? s.hooks[ev] : [];
  return g.filter((x) => !JSON.stringify(x).includes('comnyang-cat'));
}

if (remove) {
  for (const ev of Object.keys(s.hooks)) {
    s.hooks[ev] = clean(ev);
    if (s.hooks[ev].length === 0) delete s.hooks[ev];
  }
} else {
  const add = (ev, route) => { const c = clean(ev); c.push({ hooks: [{ type: 'command', command: cmd(route) }] }); s.hooks[ev] = c; };
  add('UserPromptSubmit', 'thinking');
  add('Stop', 'done');
  add('SubagentStop', 'done');
}

fs.mkdirSync(path.dirname(file), { recursive: true });
if (fs.existsSync(file)) fs.copyFileSync(file, file + '.comnyang-backup');
fs.writeFileSync(file, JSON.stringify(s, null, 2));
console.log(`${remove ? 'Removed' : 'Installed'} Pixel Screen hooks in ${file}`);
console.log('Restart Claude Code (or run /hooks) to pick up the change.');
