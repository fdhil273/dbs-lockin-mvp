const { execFileSync } = require("child_process");
const path = require("path");

const FORBIDDEN_PATTERNS = [
  { label: "tracked sync/ directory", re: /(?:^|\/)sync\// },
  { label: "tracked login_probe.js", re: /login_probe\.js$/ },
  { label: "tracked .env file", re: /(?:^|\/)\.env($|\.(?!example))/ },
];

function findTrackedSecretLeaks(rootDir = path.join(__dirname, "..")) {
  const out = execFileSync("git", ["ls-files"], {
    cwd: rootDir,
    encoding: "utf8",
  });

  const violations = [];
  for (const rawLine of out.split(/\r?\n/)) {
    const file = rawLine.trim().replace(/\\/g, "/");
    if (!file) continue;
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.re.test(file)) {
        violations.push(`${rule.label}: ${file}`);
      }
    }
  }
  return violations;
}

function checkRepoSecrets(opts = {}) {
  const rootDir = opts.root || path.join(__dirname, "..");
  const violations = findTrackedSecretLeaks(rootDir);
  if (violations.length > 0) {
    throw new Error("Tracked secret/leak files detected:\n - " + violations.join("\n - "));
  }
  return true;
}

module.exports = { checkRepoSecrets, findTrackedSecretLeaks, FORBIDDEN_PATTERNS };

if (require.main === module) {
  try {
    checkRepoSecrets();
    console.log("[check-repo-secrets] OK: no tracked secret or leak files.");
  } catch (err) {
    console.error("[check-repo-secrets] FAILED:", err && err.message ? err.message : err);
    process.exit(1);
  }
}
