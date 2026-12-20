import fs from "node:fs";
import path from "node:path";

function ts() {
  return new Date().toISOString();
}

export function createLogger({ logDir, name = "automation" }) {
  fs.mkdirSync(logDir, { recursive: true });
  const day = ts().slice(0, 10);
  const file = path.join(logDir, `${name}-${day}.log`);
  const write = (level, msg, meta) => {
    const line = `[${ts()}] [${level}] ${msg}${meta ? " " + JSON.stringify(meta) : ""}`;
    if (level === "ERROR") console.error(line);
    else console.log(line);
    fs.appendFileSync(file, line + "\n", "utf8");
  };
  return {
    file,
    info: (msg, meta) => write("INFO", msg, meta),
    warn: (msg, meta) => write("WARN", msg, meta),
    error: (msg, meta) => write("ERROR", msg, meta),
  };
}
