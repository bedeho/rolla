// Loaded before the app (electron --require) by tests/window/setup.test.ts: the system's file picker, which
// no test can click in, answers at once with the folder in ROLLA_TEST_PICK. Everything after it is the app's own.
const { dialog } = require('electron')

dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.ROLLA_TEST_PICK] })
