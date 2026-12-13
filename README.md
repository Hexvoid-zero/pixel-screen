<div align="center">
  <img src="src/renderer/icon.png" width="84" alt="">
  <h1>Pixel Screen</h1>
  <p>A pixel art companion for your Windows desktop.</p>
  <p>
    <a href="#quick-start"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-3975c6?style=flat-square"></a>
    <a href="package.json"><img alt="Built with Electron" src="https://img.shields.io/badge/Electron-33-47848f?style=flat-square&amp;logo=electron&amp;logoColor=white"></a>
    <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-529978?style=flat-square"></a>
    <a href="https://github.com/Hexvoid-zero/pixel-screen/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Hexvoid-zero/pixel-screen?style=flat-square&amp;color=ef956d"></a>
  </p>
  <p>
    <a href="#quick-start">Quick start</a> &nbsp;·&nbsp;
    <a href="#controls">Controls</a> &nbsp;·&nbsp;
    <a href="#coding-agents">Coding agents</a> &nbsp;·&nbsp;
    <a href="#build-for-windows">Build</a> &nbsp;·&nbsp;
    <a href="#star-history">Star history</a>
  </p>
  <a href="https://raw.githubusercontent.com/Hexvoid-zero/pixel-screen/main/docs/showcase.mp4">
    <img src="docs/preview.webp" width="880" alt="Pixel Screen showcase with all 12 companions, a typing animation and the focus timer">
  </a>
  <p><a href="https://raw.githubusercontent.com/Hexvoid-zero/pixel-screen/main/docs/showcase.mp4"><strong>Watch the 20-second showcase with sound</strong></a> &nbsp;·&nbsp; 1080p MP4</p>
</div>

Pixel Screen floats above your open windows. Drag it to a spare corner, start a focus session, or pin a note where you’ll see it. When a coding task finishes, your companion celebrates and shows a short message.

## Quick start

Install [Git](https://git-scm.com/downloads) and [Node.js LTS](https://nodejs.org/) with npm, then run these commands in PowerShell.

```powershell
git clone https://github.com/Hexvoid-zero/pixel-screen.git
cd pixel-screen
npm ci
npm start
```

Look in the bottom-right corner of your desktop. Right-click the companion and choose **Settings** to pick a character. If the companion is hidden, click the monitor icon in the Windows notification area to bring it back.

<p align="center">
  <img src="docs/settings.png" width="43%" alt="The companion picker with all 12 choices">
  &nbsp;&nbsp;
  <img src="docs/focus.png" width="43%" alt="A running 25-minute Pomodoro focus session">
</p>

## Controls

| Action | How to use it |
| --- | --- |
| Switch companions | Press <kbd>Ctrl</kbd> + <kbd>/</kbd> or pick a sprite in **Companion**. |
| Move the overlay | Drag the companion. Use **Screen corner → Reset** to bring it home. |
| Run a Pomodoro | Choose **Focus → Start focus**. The default cycle is 25 minutes of work and a 5-minute break. Click the countdown to stop. |
| Pin a note | Enter a **Pinned note** in **Reminders**. Clear the field to remove it. |
| Schedule a reminder | Select **Add reminder**, choose a local time, and enter a message. Use `{name}` to insert your name. |
| Hide or quit | Toggle **Visible** to hide the companion. Choose **Quit Pixel Screen** from the tray menu to exit. |

### Companions

Claude Code, Claude, ChatGPT, Ollama, GitHub Copilot, Gemini, OpenClaw, Antigravity, Perplexity, VS Code, Codex, and Code Wiki. Character selection changes the artwork. You can use any character with any coding agent.

## Coding agents

With Pixel Screen running, try the local HTTP interface. The first command shows a working status. The second triggers the completion animation and optional chime.

```powershell
curl.exe http://127.0.0.1:7842/thinking
curl.exe http://127.0.0.1:7842/done
```

Use `/idle` to clear the working state without a celebration. Check `/ping` for the current character or `/character` for the available IDs. If you change the port under **System**, update your commands to match.

<details>
<summary><strong>Connect Claude Code or another CLI</strong></summary>

For Claude Code, right-click the tray icon and choose **AI agent reactions → Connect Claude Code**. This backs up your user-level `~/.claude/settings.json` and adds prompt and stop hooks. Restart Claude Code after connecting. Choose **Disconnect Claude Code** to remove the hooks.

For a project-only setup, run `node bin/connect-claude.js --project` in the project root, adjusting the script path as needed. Add `--remove` to disconnect.

For another CLI, wrap the command with the included helper.

```powershell
node bin/comnyang-agent.js codex
```

The scripts use port 7842 by default. Set `COMNYANG_PORT` before running them if you use a different port.

</details>

## Local behavior

- Settings, notes and reminders are stored in `config.json` in Electron’s user data directory. Reminders run while Pixel Screen is open.
- The optional `uiohook-napi` module listens for system-wide typing and scrolling. The app uses keydown events to trigger animations without recording typed characters. Set `$env:COMNYANG_NO_HOOK = "1"` before `npm start` to skip the hook.
- The status listener binds to `127.0.0.1`. Local programs can send commands without authentication. You can also write `thinking`, `done`, or `idle` to `agent-status.txt` in the user data directory.

## Build for Windows

Run these commands from a checkout with dependencies installed. Build output goes to `dist/`.

| Command | Output |
| --- | --- |
| `npm run pack` | Unpacked application |
| `npm run dist` | Portable Windows executable |
| `npm run dist:installer` | NSIS setup wizard |

The Electron main process lives in [src/main.js](src/main.js). The [canvas renderer](src/renderer/companion.js) draws the sprites, and [settings.html](src/renderer/settings.html) defines the popup. The [landing page](landing/index.html) includes a browser demo.

## Star history

<p align="center">
  <a href="https://www.star-history.com/#Hexvoid-zero/pixel-screen&amp;Date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Hexvoid-zero/pixel-screen&amp;type=Date&amp;theme=dark">
      <img alt="Pixel Screen GitHub stars over time" width="760" src="https://api.star-history.com/svg?repos=Hexvoid-zero/pixel-screen&amp;type=Date">
    </picture>
  </a>
</p>

## License

The code is available under the [MIT License](LICENSE). Product names and logos belong to their respective owners. Pixel Screen is an independent project.
