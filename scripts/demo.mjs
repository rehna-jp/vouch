// One command starts the local AI server and the Vite web app (which opens the browser).
import { spawn } from "node:child_process";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const children = [];
let shuttingDown = false;

function stopAll(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
    }
  }
  setTimeout(() => process.exit(code), 300).unref();
}

function launch(args, name) {
  const child = spawn(npm, args, { stdio: "inherit" });
  children.push(child);
  child.on("error", (error) => {
    console.error(`Could not start ${name}:`, error.message);
    stopAll(1);
  });
  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    if (signal) {
      console.error(`${name} stopped (${signal}).`);
      stopAll(1);
      return;
    }
    if (code !== 0) {
      console.error(`${name} exited with code ${code}.`);
      stopAll(code ?? 1);
    }
  });
  return child;
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

console.log("Starting Vouch server (AI entry) and web app...");
launch(["--prefix", "server", "run", "start"], "Vouch server");
launch(["--prefix", "web", "run", "demo"], "Vouch web app");
