const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Runtime } = require('./runtime.cjs');

function resolveProjectRoot() {
  if (process.env.PROFICIENCY_ROOT && fs.existsSync(process.env.PROFICIENCY_ROOT)) {
    return path.resolve(process.env.PROFICIENCY_ROOT);
  }
  return app.getPath('userData');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

const root = resolveProjectRoot();
app.setName('熟练度系统');
app.setAppUserModelId('local.proficiency.studio');

const runtime = new Runtime(root);

if (app?.commandLine) app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(async () => {
  try {
    if (
      !process.env.PROFICIENCY_SKIP_AUTOSTART &&
      runtime.config.autoStart &&
      !(await runtime.status()).online
    ) {
      await runtime.start();
    }
  } catch (e) {
    runtime.log = (runtime.log + '\n启动错误：' + e.stack + '\n').slice(-24000);
  }
});

app.on('before-quit', () => runtime.dispose());

require('./workspace-main.cjs').setupWorkspace(root, runtime);
