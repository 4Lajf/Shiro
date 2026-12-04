import { app } from 'electron'

// In development, allow launching a second isolated Shiru instance (e.g. for Watch Together / Syncplay testing)
// via `SHIRU_USER_DATA_DIR` or `--user-data-dir=...` before `util.js` opens persist.json or single-instance lock runs.
if (process.env.NODE_ENV?.trim() === 'development') {
  const customUserData = (process.env.SHIRU_USER_DATA_DIR || app.commandLine.getSwitchValue('user-data-dir') || '').trim()
  if (customUserData) app.setPath('userData', customUserData)
}
