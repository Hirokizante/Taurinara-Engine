import { logger } from "./logger.js";

export async function notifyLauncherOfPortConflict(error: unknown): Promise<boolean> {
  if (!(error instanceof Error && "code" in error && error.code === "EADDRINUSE")) return false;

  if (process.connected && process.send) {
    const send = process.send.bind(process);
    await new Promise<void>((resolve) => {
      send({ type: "marinara:port-in-use" }, (sendError: Error | null) => {
        if (sendError) logger.warn(sendError, "[startup] Could not notify the launcher of the port conflict");
        resolve();
      });
    });
  }
  return true;
}
