// `console`: Herdr's default export is its global console. Here it writes to the host's stdout/stderr, which the bridge
// keeps as a log; captured before mod code runs.

export default globalThis.console;
