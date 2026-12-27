import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ID } from './client.mjs';
import { logDirectory } from './journal.mjs';

export function observerLaunchSpec(id, {
  platform = process.platform, env = process.env, node = process.execPath, directory = logDirectory()
} = {}) {
  if (platform !== 'win32' || typeof id !== 'string' || !ID.test(id)) return null;
  const root = fileURLToPath(new URL('../', import.meta.url));
  const command = "$ErrorActionPreference='Stop'; $a='\"'+$env:AOTENJO_WATCH_SCRIPT+'\" \"'+$env:AOTENJO_WATCH_LOG+'\"'; Start-Process -FilePath $env:AOTENJO_WATCH_NODE -ArgumentList $a -WorkingDirectory $env:AOTENJO_WATCH_ROOT -WindowStyle Normal";
  return {
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', command],
    options: {
      windowsHide: true, stdio: 'ignore',
      env: { ...env, AOTENJO_WATCH_NODE: node, AOTENJO_WATCH_ROOT: root,
        AOTENJO_WATCH_SCRIPT: path.join(root, 'scripts', 'watch-plays.mjs'),
        AOTENJO_WATCH_LOG: path.join(directory, id + '.jsonl') }
    }
  };
}

export function openPlayObserver(id, { launch = spawn, ...options } = {}) {
  const spec = observerLaunchSpec(id, options);
  if (!spec) return false;
  try {
    const child = launch(spec.command, spec.args, spec.options);
    child.once('error', e => console.warn('无法打开出牌观察窗口：' + e.message));
    child.once('exit', code => {
      if (code) console.warn('出牌观察窗口启动失败，PowerShell 退出码 ' + code);
    });
    child.unref();
    return true;
  } catch (e) {
    console.warn('无法打开出牌观察窗口：' + e.message);
    return false;
  }
}
