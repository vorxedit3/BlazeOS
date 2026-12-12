# BlazeOS

**BlazeOS** is a polished, browser-based desktop environment with a Windows 10-inspired interface, a BIOS-style boot sequence and a local Node.js service on port 3000.

> **Important:** BlazeOS is an original web desktop, not Microsoft Windows. It cannot run `.exe` files, install native Windows/Linux applications, access raw hardware, or bypass browser website-embedding restrictions.

## Quick start on Linux

Requirements: Node.js 16 or newer.

```bash
unzip BlazeOS.zip
cd BlazeOS
chmod +x start.sh
./start.sh
```

Open **http://localhost:3000** in Chrome, Edge, Firefox or Safari.

Or run manually:

```bash
cd BlazeOS
node server.js
```

To use a different port:

```bash
PORT=8080 node server.js
```

Stop the server with `Ctrl+C`.

## Quick start on Windows

1. Extract the ZIP.
2. Double-click `start.bat`.
3. The browser opens at `http://localhost:3000`.

If Node.js is missing, `start.bat` offers to install the LTS release through winget.

## What works

- BlazeBIOS-style POST screen showing real host CPU, memory, hostname, architecture and kernel when launched through `server.js`
- Windows-style BlazeOS loading screen
- Desktop icons, drag and drop, multi-select, selection rectangle, context menus and saved positions
- Full window manager: drag, eight-way resize, minimize, maximize, restore, close, focus, z-order, edge snapping, Alt+Tab
- Taskbar, Start menu, All apps, universal search, Task View, widgets, notification centre and quick settings
- File Explorer with IndexedDB/browser storage, folders, uploads, downloads, rename, copy, move, previews and file associations
- Recycle Bin with restore and permanent deletion
- Settings for appearance, wallpaper, accent colors, taskbar, accounts, accessibility, storage, backup and restore
- Built-in apps: Browser, Terminal, Calculator, Notes, Calendar, Clock, Image Viewer, Media Player, Text Editor, System Information and App Store
- Real local persistence through the Node JSON store when the server is running
- Lock screen, local profile and keyboard shortcuts
- GitHub-ready project structure with no build step or npm dependencies

## Real limitations

| Request | Reality |
|---|---|
| Run Windows programs | Not possible in a browser sandbox |
| Install native software | Not possible. The App Store installs BlazeOS web apps/shortcuts only |
| Access the whole Linux filesystem | Not exposed. Real disk access is sandboxed to `BlazeOS/files` |
| Open every website inside BlazeOS | Many sites send `X-Frame-Options` or CSP headers that block iframes. Use the Browser’s **Open externally** button |
| Read raw hardware sensors | Browsers do not expose them. BlazeOS shows only real data the local Node service can report |
| Replace Windows | BlazeOS is a simulation/desktop environment, not an operating system kernel |

The Terminal is a clearly labelled simulated shell, not Bash or Linux.

## GitHub

Create an empty repository, then from the extracted folder:

```bash
git init
git add .
git commit -m "Initial BlazeOS commit"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/BlazeOS.git
git push -u origin main
```

The included `.gitignore` excludes runtime data, `node_modules`, logs and OS files.

To clone and run later:

```bash
git clone https://github.com/YOUR-USERNAME/BlazeOS.git
cd BlazeOS
node server.js
```

## Network / port 3000

The server binds to `127.0.0.1` by default for safety. It is intended for local use at `http://localhost:3000`.

To expose it on your LAN, you must deliberately change `HOST` in `server.js`. Do not expose an unauthenticated desktop to the public internet.

## Keyboard shortcuts

- Win / Meta: Start menu
- Win+E: File Explorer
- Win+I: Settings
- Win+D: Show desktop
- Alt+Tab: Switch windows
- Alt+F4: Close active window
- Escape: Close popups
- Delete: Move selected Explorer item to Recycle Bin

## Project structure

```
BlazeOS/
  index.html
  styles.css
  app.js
  server.js
  start.bat
  start.sh
  open-ui.bat
  assets/
  data/            (created at runtime, excluded from Git)
  package.json
  README.md
```

## License

MIT. BlazeOS is an original project and is not affiliated with Microsoft.

## Running on a remote server or cloud workspace

By default BlazeOS listens on `127.0.0.1` only. To reach it from another machine (for example a cloud dev workspace preview URL):

```bash
HOST=0.0.0.0 ALLOWED_HOSTS=your-preview-hostname.example.com PORT=3000 node server.js
```

Only do this on a private or authenticated URL. BlazeOS has no login and can write to `BlazeOS/files`.

## Real host features (Linux backend)

- **This PC / System Information / Task Manager** show the real CPU, RAM, disks, processes, OS and network of the machine running `node server.js`.
- **Terminal** runs real shell commands on the host (non-interactive).
- **Linux Software** installs and removes real packages with apt.
- **.exe files**: double-click an `.exe` in *Real files* to run it with Wine (install Wine from Linux Software). Console programs show their output; programs with their own windows need a display server, which a browser desktop cannot show.
- **Run** dialog: `Ctrl+Alt+R`. **Task Manager**: `Ctrl+Shift+Esc`. Right-click the Start button for the Win+X style menu.

### Admin key
Commands, package installs and ending processes require an admin key. It is printed when the server starts and saved in `data/admin.key`. You are asked for it once per browser session. Set your own with `BLAZE_KEY=yourpassword node server.js`.

Anyone with the key can run any command as the user that started the server. Do not share the key or run BlazeOS as root on an exposed URL unless you accept that risk.
