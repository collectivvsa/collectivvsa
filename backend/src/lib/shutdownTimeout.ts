// How long a server process may spend shutting down cleanly before it forces its own exit. It is shorter
// than the time the hosting platform allows between asking a process to stop and stopping it.

export const SHUTDOWN_TIMEOUT_MS = 8_000;
