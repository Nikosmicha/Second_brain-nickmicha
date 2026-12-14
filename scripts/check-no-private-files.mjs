// Fails if personal data, AI models or secrets are about to be committed.
// The repository is public: only code and made-up examples belong in it.
import { execFileSync } from "node:child_process";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

const forbidden = [
  [/\.gguf(\.part)?$/i, "AI model file"],
  [/(^|\/)\.env(\..+)?$/i, "environment file"],
  [/(^|\/)secrets\.env$/i, "secrets file"],
  [/\.(jks|keystore|p12|pem|key)$/i, "signing key or certificate"],
  [/(^|\/)keystore\.properties$/i, "keystore settings"],
  [/(^|\/)\.kos\//, "app data folder (.kos)"],
  [/\.sqlite(-wal|-shm)?$/i, "database file"],
];

const allowed = new Set([".env.example"]);
const problems = [];
for (const file of files) {
  if (allowed.has(file)) continue;
  for (const [pattern, why] of forbidden) {
    if (pattern.test(file)) problems.push(`${file}  ←  ${why}`);
  }
}

if (problems.length > 0) {
  console.error("These files must not be in the repository:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`OK: ${files.length} files checked, no private files.`);
