const { execFile } = require("child_process");
const path = require("path");

function git(args, cwd) {
  return new Promise((resolve, reject) =>
    execFile(
      "git",
      args,
      { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } },
      (error, stdout, stderr) => {
        if (error) {
          const err = new Error((stderr || stdout || error.message).trim());
          err.code = error.code;
          reject(err);
        } else resolve(stdout);
      }
    )
  );
}

const MAX_FILES = 200;

function statusCode(xy) {
  if (xy === "??") return "U";
  if (["UU", "AA", "DD", "AU", "UA", "DU", "UD"].includes(xy)) return "C";
  if (xy.includes("D")) return "D";
  if (xy[0] === "A") return "A";
  if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R") return "R";
  return "M";
}

function parseStatus(out) {
  const tokens = out.split("\0");
  let branch = "";
  let upstream = null;
  let ahead = 0;
  let behind = 0;
  const files = [];
  let i = 0;
  if (tokens[0] && tokens[0].startsWith("## ")) {
    const m = /^## (?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(tokens[0]);
    if (m) {
      branch = m[1];
      upstream = m[2] || null;
      const a = /ahead (\d+)/.exec(m[3] || "");
      const b = /behind (\d+)/.exec(m[3] || "");
      ahead = a ? Number(a[1]) : 0;
      behind = b ? Number(b[1]) : 0;
    }
    i = 1;
  }
  for (; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const file = token.slice(3);
    if (xy === "!!") continue;
    let orig;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") orig = tokens[++i]; // original path follows
    const entry = { path: file.replace(/\\/g, "/"), status: statusCode(xy), staged: xy[0] !== " " && xy[0] !== "?" };
    if (orig && xy[0] !== "C" && xy[1] !== "C") entry.orig = orig.replace(/\\/g, "/");
    files.push(entry);
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const more = Math.max(0, files.length - MAX_FILES);
  return {
    branch: branch === "HEAD (no branch)" ? "detached HEAD" : branch,
    upstream,
    ahead,
    behind,
    files: files.slice(0, MAX_FILES),
    more,
  };
}

async function summary(cwd) {
  let root;
  try {
    root = path.normalize((await git(["rev-parse", "--show-toplevel"], cwd)).trim());
  } catch (error) {
    return { ok: false, reason: error.code === "ENOENT" ? "no-git" : "not-repo" };
  }
  try {
    const out = await git(["status", "--porcelain=v1", "-b", "-z", "-uall"], root);
    return { ok: true, root, ...parseStatus(out) };
  } catch (error) {
    return { ok: false, reason: "error", message: error.message };
  }
}

// `files` are status entries ({ path, orig? }). Only the selected files are committed.
async function commit(root, files, message) {
  const paths = files.map((f) => f.path);
  const withOriginals = files.flatMap((f) => (f.orig ? [f.path, f.orig] : [f.path]));
  await git(["add", "-A", "--", ...paths], root);
  await git(["commit", "-m", message, "--", ...withOriginals], root);
}

async function discard(root, file, status) {
  if (status === "U") return "trash";
  if (status === "A") {
    await git(["rm", "--cached", "-q", "-f", "--", file], root);
    return "trash";
  }
  await git(["checkout", "HEAD", "--", file], root);
  return "restored";
}

function suggestMessage(files) {
  if (!files.length) return "";
  const verb = (f) => (f.status === "A" || f.status === "U" ? "Add" : f.status === "D" ? "Remove" : "Update");
  const verbs = new Set(files.map(verb));
  const v = verbs.size === 1 ? [...verbs][0] : "Update";
  const names = files.map((f) => path.posix.basename(f.path));
  if (files.length === 1) return `${verb(files[0])} ${names[0]}`;
  if (files.length <= 3) return `${v} ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const tops = new Set(files.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : "")));
  if (tops.size === 1 && !tops.has("")) return `${v} ${files.length} files in ${[...tops][0]}`;
  return `${v} ${files.length} files`;
}

module.exports = { summary, commit, discard, suggestMessage, parseStatus };
