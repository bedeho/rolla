// Loaded before the app (electron --require) by tests/helpers/window.ts: the system's file picker, which
// no test can click in, answers at once with the folder in ROLLA_TEST_PICK, or with several, separated as in
// PATH. Everything after it is the app's own.
const { delimiter } = require('node:path')
const { dialog } = require('electron')

dialog.showOpenDialog = async () => ({ canceled: false, filePaths: process.env.ROLLA_TEST_PICK.split(delimiter) })
