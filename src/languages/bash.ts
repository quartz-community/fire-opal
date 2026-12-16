// Bash as Obsidian has it: prism-bash.js (also `sh` and `shell`). Token types in Obsidian's
// order. The grammar is recursive: a double-quoted string or heredoc holds command
// substitutions, which hold most of Bash's own token types, and the command after a heredoc's
// tag is Bash again.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

function is(text: string, i: number, c: string): boolean {
  return i >= 0 && i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[\s;|&]` */
const isDelimiter = (c: number) => c === 0x3b || c === 0x7c || c === 0x26 || isSpace(c);

/** `(?=$|[)\s;|&])` at `i` (`$` without the m flag: the end of the text) */
const commandEnds = (text: string, i: number) =>
  i >= text.length || text.charCodeAt(i) === 0x29 || isDelimiter(text.charCodeAt(i));

/**
 * `(^|[\s;|&]|[<>]\()` + core, the lookbehind removed: `core(text, k)` returns the end of a
 * match at `k`, or -1. At each start the alternatives are tried in order.
 */
function afterDelimiter(core: (text: string, k: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i <= n; i++) {
      if (i === 0) {
        const e = core(text, 0);
        if (e >= 0) return { index: 0, length: e };
      }
      if (i >= n) break;
      const c = text.charCodeAt(i);
      if (isDelimiter(c)) {
        const e = core(text, i + 1);
        if (e >= 0) return { index: i + 1, length: e - i - 1 };
      } else if ((c === 0x3c || c === 0x3e) && at(text, i + 1) === 0x28) {
        const e = core(text, i + 2);
        if (e >= 0) return { index: i + 2, length: e - i - 2 };
      }
    }
    return null;
  };
}

/** Words by their first character, in the regex's order. */
function byFirst(list: readonly string[]): Map<number, string[]> {
  const m = new Map<number, string[]>();
  for (const w of list) {
    const c = w.charCodeAt(0);
    m.set(c, [...(m.get(c) ?? []), w]);
  }
  return m;
}

/**
 * `(?:a|b|…)(?=$|[)\s;|&])` at `k`: the end, or -1. The first alternative (in order) whose
 * lookahead holds: a shorter word that fails it lets a longer one (`apt`, `apt-cache`) try.
 */
function commandWord(table: Map<number, string[]>) {
  return (text: string, k: number): number => {
    if (k >= text.length) return -1;
    const candidates = table.get(text.charCodeAt(k));
    if (!candidates) return -1;
    for (const w of candidates) {
      if (text.startsWith(w, k) && commandEnds(text, k + w.length)) return k + w.length;
    }
    return -1;
  };
}

// prettier-ignore
const ENVIRONMENT = ["BASH", "BASHOPTS", "BASH_ALIASES", "BASH_ARGC", "BASH_ARGV", "BASH_CMDS", "BASH_COMPLETION_COMPAT_DIR", "BASH_LINENO", "BASH_REMATCH", "BASH_SOURCE", "BASH_VERSINFO", "BASH_VERSION", "COLORTERM", "COLUMNS", "COMP_WORDBREAKS", "DBUS_SESSION_BUS_ADDRESS", "DEFAULTS_PATH", "DESKTOP_SESSION", "DIRSTACK", "DISPLAY", "EUID", "GDMSESSION", "GDM_LANG", "GNOME_KEYRING_CONTROL", "GNOME_KEYRING_PID", "GPG_AGENT_INFO", "GROUPS", "HISTCONTROL", "HISTFILE", "HISTFILESIZE", "HISTSIZE", "HOME", "HOSTNAME", "HOSTTYPE", "IFS", "INSTANCE", "JOB", "LANG", "LANGUAGE", "LC_ADDRESS", "LC_ALL", "LC_IDENTIFICATION", "LC_MEASUREMENT", "LC_MONETARY", "LC_NAME", "LC_NUMERIC", "LC_PAPER", "LC_TELEPHONE", "LC_TIME", "LESSCLOSE", "LESSOPEN", "LINES", "LOGNAME", "LS_COLORS", "MACHTYPE", "MAILCHECK", "MANDATORY_PATH", "NO_AT_BRIDGE", "OLDPWD", "OPTERR", "OPTIND", "ORBIT_SOCKETDIR", "OSTYPE", "PAPERSIZE", "PATH", "PIPESTATUS", "PPID", "PS1", "PS2", "PS3", "PS4", "PWD", "RANDOM", "REPLY", "SECONDS", "SELINUX_INIT", "SESSION", "SESSIONTYPE", "SESSION_MANAGER", "SHELL", "SHELLOPTS", "SHLVL", "SSH_AUTH_SOCK", "TERM", "UID", "UPSTART_EVENTS", "UPSTART_INSTANCE", "UPSTART_JOB", "UPSTART_SESSION", "USER", "WINDOWID", "XAUTHORITY", "XDG_CONFIG_DIRS", "XDG_CURRENT_DESKTOP", "XDG_DATA_DIRS", "XDG_GREETER_DATA_DIR", "XDG_MENU_PREFIX", "XDG_RUNTIME_DIR", "XDG_SEAT", "XDG_SEAT_PATH", "XDG_SESSION_DESKTOP", "XDG_SESSION_ID", "XDG_SESSION_PATH", "XDG_SESSION_TYPE", "XDG_VTNR", "XMODIFIERS"];
const ENVIRONMENT_BY_FIRST = byFirst(ENVIRONMENT);

/**
 * `(?:ENVIRONMENT)\b` at `i` (the `\b` before it is the caller's): the length, or 0. With `\b`
 * after it at most one name can match.
 */
function environmentAt(text: string, i: number): number {
  if (i >= text.length) return 0;
  const candidates = ENVIRONMENT_BY_FIRST.get(text.charCodeAt(i));
  if (!candidates) return 0;
  for (const w of candidates) {
    if (text.startsWith(w, i) && !isWord(at(text, i + w.length))) return w.length;
  }
  return 0;
}

// prettier-ignore
const FUNCTIONS = ["add", "apropos", "apt", "apt-cache", "apt-get", "aptitude", "aspell", "automysqlbackup", "awk", "basename", "bash", "bc", "bconsole", "bg", "bzip2", "cal", "cargo", "cat", "cfdisk", "chgrp", "chkconfig", "chmod", "chown", "chroot", "cksum", "clear", "cmp", "column", "comm", "composer", "cp", "cron", "crontab", "csplit", "curl", "cut", "date", "dc", "dd", "ddrescue", "debootstrap", "df", "diff", "diff3", "dig", "dir", "dircolors", "dirname", "dirs", "dmesg", "docker", "docker-compose", "du", "egrep", "eject", "env", "ethtool", "expand", "expect", "expr", "fdformat", "fdisk", "fg", "fgrep", "file", "find", "fmt", "fold", "format", "free", "fsck", "ftp", "fuser", "gawk", "git", "gparted", "grep", "groupadd", "groupdel", "groupmod", "groups", "grub-mkconfig", "gzip", "halt", "head", "hg", "history", "host", "hostname", "htop", "iconv", "id", "ifconfig", "ifdown", "ifup", "import", "install", "ip", "java", "jobs", "join", "kill", "killall", "less", "link", "ln", "locate", "logname", "logrotate", "look", "lpc", "lpr", "lprint", "lprintd", "lprintq", "lprm", "ls", "lsof", "lynx", "make", "man", "mc", "mdadm", "mkconfig", "mkdir", "mke2fs", "mkfifo", "mkfs", "mkisofs", "mknod", "mkswap", "mmv", "more", "most", "mount", "mtools", "mtr", "mutt", "mv", "nano", "nc", "netstat", "nice", "nl", "node", "nohup", "notify-send", "npm", "nslookup", "op", "open", "parted", "passwd", "paste", "pathchk", "ping", "pkill", "pnpm", "podman", "podman-compose", "popd", "pr", "printcap", "printenv", "ps", "pushd", "pv", "quota", "quotacheck", "quotactl", "ram", "rar", "rcp", "reboot", "remsync", "rename", "renice", "rev", "rm", "rmdir", "rpm", "rsync", "scp", "screen", "sdiff", "sed", "sendmail", "seq", "service", "sftp", "sh", "shellcheck", "shuf", "shutdown", "sleep", "slocate", "sort", "split", "ssh", "stat", "strace", "su", "sudo", "sum", "suspend", "swapon", "sync", "sysctl", "tac", "tail", "tar", "tee", "time", "timeout", "top", "touch", "tr", "traceroute", "tsort", "tty", "umount", "uname", "unexpand", "uniq", "units", "unrar", "unshar", "unzip", "update-grub", "uptime", "useradd", "userdel", "usermod", "users", "uudecode", "uuencode", "v", "vcpkg", "vdir", "vi", "vim", "virsh", "vmstat", "wait", "watch", "wc", "wget", "whereis", "which", "who", "whoami", "write", "xargs", "xdg-open", "yarn", "yes", "zenity", "zip", "zsh", "zypper"];

// prettier-ignore
const KEYWORDS = ["case", "do", "done", "elif", "else", "esac", "fi", "for", "function", "if", "in", "select", "then", "until", "while"];

// prettier-ignore
const BUILTINS = [".", ":", "alias", "bind", "break", "builtin", "caller", "cd", "command", "continue", "declare", "echo", "enable", "eval", "exec", "exit", "export", "getopts", "hash", "help", "let", "local", "logout", "mapfile", "printf", "pwd", "read", "readarray", "readonly", "return", "set", "shift", "shopt", "source", "test", "times", "trap", "type", "typeset", "ulimit", "umask", "unalias", "unset"];

/** `^#!\s*\/.*` (no m flag: only at the start of the text) */
const shebang: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#!")) return null;
  const k = skipSpace(text, 2);
  if (!is(text, k, "/")) return null;
  return { index: 0, length: nextLineEnd(text, k + 1) };
};

/** `(^|[^"{\\$])#.*` */
const comment: Matcher = (text, from) => {
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    if (q > 0) {
      if (q - 1 < from) continue;
      const c = text.charCodeAt(q - 1);
      if (c === 0x22 || c === 0x7b || c === 0x5c || c === 0x24) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/** `[\w-]+` at `i`: the end. */
function nameEnd(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (isWord(c) || c === 0x2d) i++;
    else break;
  }
  return i;
}

/** `(?=(?:\s*\(?:\s*\))?\s*\{)` at `i` (sic: `\(?:` is an optional `(` and a colon) */
function bodyFollows(text: string, i: number): boolean {
  let k = skipSpace(text, i);
  if (is(text, k, "(")) k++;
  if (is(text, k, ":")) {
    const close = skipSpace(text, k + 1);
    if (is(text, close, ")") && is(text, skipSpace(text, close + 1), "{")) return true;
  }
  return is(text, skipSpace(text, i), "{");
}

/** `(\bfunction\s+)[\w-]+(?=(?:\s*\(?:\s*\))?\s*\{)` */
const functionName: Matcher = (text, from) => {
  for (let s = text.indexOf("function", from); s >= 0; s = text.indexOf("function", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    const k = skipSpace(text, s + 8);
    if (k === s + 8) continue;
    const e = nameEnd(text, k);
    if (e > k && bodyFollows(text, e)) return { index: k, length: e - k };
  }
  return null;
};

/** `(?=\s*\(\s*\)\s*\{)` at `i` */
function parensThenBrace(text: string, i: number): boolean {
  let k = skipSpace(text, i);
  if (!is(text, k, "(")) return false;
  k = skipSpace(text, k + 1);
  if (!is(text, k, ")")) return false;
  return is(text, skipSpace(text, k + 1), "{");
}

/**
 * `\b[\w-]+(?=\s*\(\s*\)\s*\{)`: every start in a run of `[\w-]` ends where the run does, so the
 * lookahead is checked once per run, and the run's first `\b` from `from` on is the match.
 */
const functionNameParens: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c) && c !== 0x2d) continue;
    const e = nameEnd(text, s);
    if (parensThenBrace(text, e)) {
      for (let b = s; b < e; b++) {
        if (isWord(at(text, b - 1)) !== isWord(text.charCodeAt(b)))
          return { index: b, length: e - b };
      }
    }
    s = e;
  }
  return null;
};

/** `(\b(?:for|select)\s+)\w+(?=\s+in\s)` */
const forOrSelect: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x66 && c !== 0x73) continue;
    if (isWord(at(text, s - 1))) continue;
    const kw = text.startsWith("for", s) ? 3 : text.startsWith("select", s) ? 6 : 0;
    if (!kw) continue;
    const k = skipSpace(text, s + kw);
    if (k === s + kw) continue;
    const e = wordsEnd(text, k);
    if (e === k) continue;
    const i = skipSpace(text, e);
    if (i > e && text.startsWith("in", i) && isSpace(at(text, i + 2)))
      return { index: k, length: e - k };
  }
  return null;
};

/** `\w+(?:\.\w+)*` at `k`: the end, or -1. */
function dottedName(text: string, k: number): number {
  let e = wordsEnd(text, k);
  if (e === k) return -1;
  while (is(text, e, ".") && isWord(at(text, e + 1))) e = wordsEnd(text, e + 1);
  return e;
}

/** `(^|[\s;|&]|[<>]\()\w+(?:\.\w+)*(?=\+?=)` */
const assignLeft = afterDelimiter((text, k) => {
  const e = dottedName(text, k);
  if (e < 0) return -1;
  return is(text, e, "=") || (is(text, e, "+") && is(text, e + 1, "=")) ? e : -1;
});

/** `(^|[\s;|&]|[<>]\()\b(?:ENVIRONMENT)\b` */
const assignedEnvironment = afterDelimiter((text, k) => {
  if (isWord(at(text, k - 1))) return -1;
  const l = environmentAt(text, k);
  return l ? k + l : -1;
});

/** `\w+(?:\.\w+)*(?=[=\s]|$)` at `k`: the end, or -1. */
function parameterTail(text: string, k: number): number {
  const e = dottedName(text, k);
  if (e < 0) return -1;
  return e >= text.length || is(text, e, "=") || isSpace(text.charCodeAt(e)) ? e : -1;
}

/** `-{1,2}(?:\w+:[+-]?)?\w+(?:\.\w+)*(?=[=\s]|$)` at `q` */
function parameterAt(text: string, q: number): number {
  const k = is(text, q + 1, "-") ? q + 2 : q + 1;
  const w = wordsEnd(text, k);
  if (w > k && is(text, w, ":")) {
    let p = w + 1;
    if (is(text, p, "+") || is(text, p, "-")) p++;
    const e = parameterTail(text, p);
    if (e >= 0) return e;
  }
  return parameterTail(text, k);
}

/** `(^|\s)-{1,2}…` */
const parameter: Matcher = (text, from) => {
  for (let q = text.indexOf("-", from); q >= 0; q = text.indexOf("-", q + 1)) {
    if (q > 0 && (q - 1 < from || !isSpace(text.charCodeAt(q - 1)))) continue;
    const e = parameterAt(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `(?:\r?\n|\r)TAG` from `body` on: the end of the first, or -1. A `\r\n` before the tag ends
 * where its `\n` does, so the first `\nTAG` or `\rTAG` decides.
 */
function heredocEnd(text: string, body: number, tag: string): number {
  const a = nextOccurrence(text, "\n" + tag, body);
  const b = nextOccurrence(text, "\r" + tag, body);
  const p = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  return p < 0 ? -1 : p + 1 + tag.length;
}

/**
 * `((?:^|[^<])<<-?\s*)(\w+)\s[\s\S]*?(?:\r?\n|\r)\2`, or with `quoted`,
 * `((?:^|[^<])<<-?\s*)(["'])(\w+)\2\s[\s\S]*?(?:\r?\n|\r)\3`.
 */
function heredoc(quoted: boolean): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, "<<", from); q >= 0; q = nextOccurrence(text, "<<", q + 1)) {
      if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === 0x3c)) continue;
      let k = q + 2;
      if (is(text, k, "-")) k++;
      k = skipSpace(text, k);
      const start = k;
      if (quoted) {
        if (!is(text, k, '"') && !is(text, k, "'")) continue;
        k++;
      }
      const tagEnd = wordsEnd(text, k);
      if (tagEnd === k) continue;
      let body = tagEnd;
      if (quoted) {
        if (text[body] !== text[start]) continue;
        body++;
      }
      if (!isSpace(at(text, body))) continue;
      const end = heredocEnd(text, body + 1, text.slice(k, tagEnd));
      if (end >= 0) return { index: start, length: end - start };
    }
    return null;
  };
}

/**
 * The body of `"(?:\\[\s\S]|\$\([^)]+\)|\$(?!\()|`[^`]+`|[^"\\`$])*"` from `k`: the end, or -1.
 * Each character allows one alternative at most, so the loop never backtracks into a closing
 * quote: the string ends at the first `"` it reaches, or not at all.
 */
function doubleQuotedEnd(text: string, k: number): number {
  return memoized(memo(text, "bash-double-quoted"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x22) return { done: i + 1 };
    if (c === 0x5c) return i + 1 < text.length ? i + 2 : { done: -1 };
    if (c === 0x24) {
      if (!is(text, i + 1, "(")) return i + 1;
      const close = nextOccurrence(text, ")", i + 2);
      return close > i + 2 ? close + 1 : { done: -1 };
    }
    if (c === 0x60) {
      const close = nextOccurrence(text, "`", i + 1);
      return close > i + 1 ? close + 1 : { done: -1 };
    }
    return i + 1;
  });
}

/** `(^|[^\\](?:\\\\)*)"…"`: a quote after an even run of backslashes that follows a character. */
const doubleQuoted: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q > 0) {
      let b = q;
      while (b > 0 && text.charCodeAt(b - 1) === 0x5c) b--;
      // the lookbehind's first character: not a backslash, at `from` or later
      if ((q - b) % 2 === 1 || b === 0 || b - 1 < from) continue;
    }
    const end = doubleQuotedEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `(^|[^$\\])'[^']*'` */
const singleQuoted: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    if (q > 0) {
      if (q - 1 < from) continue;
      const c = text.charCodeAt(q - 1);
      if (c === 0x24 || c === 0x5c) continue;
    }
    const close = nextOccurrence(text, "'", q + 1);
    return close < 0 ? null : { index: q, length: close + 1 - q };
  }
  return null;
};

/** `\$'(?:[^'\\]|\\[\s\S])*'` */
const ansiQuoted: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$'", from); s >= 0; s = nextOccurrence(text, "$'", s + 1)) {
    const end = memoized(memo(text, "bash-ansi-quoted"), s + 2, (i) => {
      if (i >= text.length) return { done: -1 };
      const c = text.charCodeAt(i);
      if (c === 0x27) return { done: i + 1 };
      if (c === 0x5c) return i + 1 < text.length ? i + 2 : { done: -1 };
      return i + 1;
    });
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `\$?\b(?:ENVIRONMENT)\b`: whole words only (a `\b` is only at a run's start). */
const environment: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x24) {
      const l = environmentAt(text, s + 1);
      if (l) return { index: s, length: l + 1 };
      continue;
    }
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      const l = environmentAt(text, s);
      if (l) return { index: s, length: l };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\$\b(?:ENVIRONMENT)\b` */
const dollarEnvironment: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const l = environmentAt(text, s + 1);
    if (l) return { index: s, length: l + 1 };
  }
  return null;
};

/** `(\{)\b(?:ENVIRONMENT)\b` */
const braceEnvironment: Matcher = (text, from) => {
  for (let s = text.indexOf("{", from); s >= 0; s = text.indexOf("{", s + 1)) {
    const l = environmentAt(text, s + 1);
    if (l) return { index: s + 1, length: l };
  }
  return null;
};

/**
 * `\$?\(\([\s\S]+?\)\)`: the first `((` from `from` on (with the `$` before it), to the first
 * `))` after a character. Without one, no later `((` has one either.
 */
const arithmetic: Matcher = (text, from) => {
  const q = nextOccurrence(text, "((", from);
  if (q < 0) return null;
  const close = nextOccurrence(text, "))", q + 3);
  if (close < 0) return null;
  const s = q - 1 >= from && text.charCodeAt(q - 1) === 0x24 ? q - 1 : q;
  return { index: s, length: close + 2 - s };
};

/** `(^\$\(\([\s\S]+)\)\)`: the last `))` after `$((` and a character. */
const arithmeticClose: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("$((")) return null;
  const p = text.lastIndexOf("))");
  return p >= 4 ? { index: p, length: 2 } : null;
};

/** `^\$\(\(` */
const arithmeticOpen: Matcher = (text, from) =>
  from === 0 && text.startsWith("$((") ? { index: 0, length: 3 } : null;

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `(?:\.\d*)?(?:[Ee]-?\d+)?` after the digits that end at `e`: the end. */
function arithmeticNumberRest(text: string, e: number, fraction: boolean): number {
  if (fraction && is(text, e, ".")) {
    e++;
    while (isDigit(at(text, e))) e++;
  }
  const c = at(text, e);
  if (c === 0x45 || c === 0x65) {
    const d = is(text, e + 1, "-") ? e + 2 : e + 1;
    if (isDigit(at(text, d))) {
      e = d;
      while (isDigit(at(text, e))) e++;
    }
  }
  return e;
}

/** `\b0x[\dA-Fa-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee]-?\d+)?` */
const arithmeticNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) continue;
      if (c === 0x30 && is(text, s + 1, "x")) {
        let e = s + 2;
        while (isHex(at(text, e))) e++;
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = s + 1;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: arithmeticNumberRest(text, e, true) - s };
    }
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: arithmeticNumberRest(text, e, false) - s };
    }
  }
  return null;
};

/** `--|\+\+|\*\*=?|<<=?|>>=?|&&|\|\||[=!+\-*\/%<>^&|]=?|[?~:]` at `s`: the length, or 0. */
function arithmeticOperatorAt(text: string, s: number): number {
  const c = text[s]!;
  const n = text[s + 1];
  if ((c === "-" || c === "+" || c === "&" || c === "|") && n === c) return 2;
  if ((c === "*" || c === "<" || c === ">") && n === c) return text[s + 2] === "=" ? 3 : 2;
  if ("=!+-*/%<>^&|".includes(c)) return n === "=" ? 2 : 1;
  if (c === "?" || c === "~" || c === ":") return 1;
  return 0;
}

const arithmeticOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const l = arithmeticOperatorAt(text, s);
    if (l) return { index: s, length: l };
  }
  return null;
};

/** `\(\(?|\)\)?|,|;` */
const arithmeticPunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s];
    if (c === "(" || c === ")") return { index: s, length: text[s + 1] === c ? 2 : 1 };
    if (c === "," || c === ";") return { index: s, length: 1 };
  }
  return null;
};

/**
 * The loop of `\$\((?:\([^)]+\)|[^()])+\)` from `k`: the end of its closing `)`, or -1. A `(`
 * allows only the inner group, any other character but `)` only itself: no backtracking.
 */
function substitutionEnd(text: string, k: number): number {
  return memoized(memo(text, "bash-substitution"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x29) return { done: i + 1 };
    if (c === 0x28) {
      const close = nextOccurrence(text, ")", i + 1);
      return close > i + 1 ? close + 1 : { done: -1 };
    }
    return i + 1;
  });
}

/** `\$\((?:\([^)]+\)|[^()])+\)|`[^`]+`` */
const substitution: Matcher = (text, from) => {
  let d = nextOccurrence(text, "$(", from);
  let b = nextOccurrence(text, "`", from);
  while (d >= 0 || b >= 0) {
    if (d >= 0 && (b < 0 || d < b)) {
      if (!is(text, d + 2, ")")) {
        const end = substitutionEnd(text, d + 2);
        if (end >= 0) return { index: d, length: end - d };
      }
      d = nextOccurrence(text, "$(", d + 1);
    } else {
      const close = nextOccurrence(text, "`", b + 1);
      if (close > b + 1) return { index: b, length: close + 1 - b };
      // a backtick without another: none later has one (-1); an empty pair: the second starts again
      b = close;
    }
  }
  return null;
};

/** `^\$\(|^`|\)$|`$` */
const substitutionDelimiter: Matcher = (text, from) => {
  if (from === 0) {
    if (text.startsWith("$(")) return { index: 0, length: 2 };
    if (text.startsWith("`")) return { index: 0, length: 1 };
  }
  const last = text.length - 1;
  return last >= from && (is(text, last, ")") || is(text, last, "`"))
    ? { index: last, length: 1 }
    : null;
};

/** `\$\{[^}]+\}`: without a `}` after one, no later `${` has one either. */
const braceExpansion: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "${", from); s >= 0; s = nextOccurrence(text, "${", s + 1)) {
    const close = nextOccurrence(text, "}", s + 2);
    if (close < 0) return null;
    if (close > s + 2) return { index: s, length: close + 1 - s };
  }
  return null;
};

/** `:[-=?+]?|[!\/]|##?|%%?|\^\^?|,,?` */
const braceOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    const n = text[s + 1];
    if (c === ":") return { index: s, length: n !== undefined && "-=?+".includes(n) ? 2 : 1 };
    if (c === "!" || c === "/") return { index: s, length: 1 };
    if (c === "#" || c === "%" || c === "^" || c === ",")
      return { index: s, length: n === c ? 2 : 1 };
  }
  return null;
};

/** `[\[\]]` */
const bracket: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x5b || c === 0x5d) return { index: s, length: 1 };
  }
  return null;
};

/** `\$(?:\w+|[#?*!@$])` */
const simpleVariable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const e = wordsEnd(text, s + 1);
    if (e > s + 1) return { index: s, length: e - s };
    const n = text[s + 1];
    if (n !== undefined && "#?*!@$".includes(n)) return { index: s, length: 2 };
  }
  return null;
};

/** `\\(?:[abceEfnrtv\\"]|O?[0-7]{1,3}|U[0-9a-fA-F]{8}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{1,2})` at `s` */
function entityAt(text: string, s: number): number {
  const c = text[s + 1];
  if (c === undefined) return 0;
  if ('abceEfnrtv\\"'.includes(c)) return 2;
  const isOctal = (i: number) => {
    const d = at(text, i);
    return d >= 0x30 && d <= 0x37;
  };
  const hexRun = (i: number, max: number) => {
    let e = i;
    while (e - i < max && isHex(at(text, e))) e++;
    return e - i;
  };
  const o = c === "O" && isOctal(s + 2) ? s + 2 : s + 1;
  if (isOctal(o)) {
    let e = o + 1;
    while (e < o + 3 && isOctal(e)) e++;
    return e - s;
  }
  if (c === "U" && hexRun(s + 2, 8) === 8) return 10;
  if (c === "u" && hexRun(s + 2, 4) === 4) return 6;
  if (c === "x") {
    const h = hexRun(s + 2, 2);
    if (h) return 2 + h;
  }
  return 0;
}

const entityMatch: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const l = entityAt(text, s);
    if (l) return { index: s, length: l };
  }
  return null;
};

/** `(^(["']?)\w+\2)[ \t]+\S.*`: only at the start of the text. */
const commandAfterHeredocMatch: Matcher = (text, from) => {
  if (from !== 0) return null;
  let k = 0;
  const quote = text[0] === '"' || text[0] === "'" ? text[0] : undefined;
  if (quote) k = 1;
  const e = wordsEnd(text, k);
  if (e === k) return null;
  let g = e;
  if (quote) {
    if (text[e] !== quote) return null;
    g++;
  }
  let p = g;
  while (is(text, p, " ") || is(text, p, "\t")) p++;
  if (p === g || p >= text.length || isSpace(text.charCodeAt(p))) return null;
  return { index: g, length: nextLineEnd(text, p + 1) - g };
};

/** `\B&\d\b` */
const fileDescriptor: Matcher = (text, from) => {
  for (let s = text.indexOf("&", from); s >= 0; s = text.indexOf("&", s + 1)) {
    if (!isWord(at(text, s - 1)) && isDigit(at(text, s + 1)) && !isWord(at(text, s + 2)))
      return { index: s, length: 2 };
  }
  return null;
};

/**
 * `\d?<>|>\||\+=|=[=~]?|!=?|<<[<-]?|[&\d]?>>|\d[<>]&?|[<>][&=]?|&[>&]?|\|[&|]?` at `s`: the
 * length, or 0. The alternatives in order.
 */
function operatorAt(text: string, s: number): number {
  const c = text[s]!;
  const n = text[s + 1];
  const d = isDigit(text.charCodeAt(s));
  if (d && n === "<" && text[s + 2] === ">") return 3;
  if (c === "<" && n === ">") return 2;
  if (c === ">" && n === "|") return 2;
  if (c === "+" && n === "=") return 2;
  if (c === "=") return n === "=" || n === "~" ? 2 : 1;
  if (c === "!") return n === "=" ? 2 : 1;
  if (c === "<" && n === "<") return text[s + 2] === "<" || text[s + 2] === "-" ? 3 : 2;
  if ((c === "&" || d) && n === ">" && text[s + 2] === ">") return 3;
  if (c === ">" && n === ">") return 2;
  if (d && (n === "<" || n === ">")) return text[s + 2] === "&" ? 3 : 2;
  if (c === "<" || c === ">") return n === "&" || n === "=" ? 2 : 1;
  if (c === "&") return n === ">" || n === "&" ? 2 : 1;
  if (c === "|") return n === "&" || n === "|" ? 2 : 1;
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const l = operatorAt(text, s);
    if (l) return { index: s, length: l };
  }
  return null;
};

/** `^\d` */
const leadingDigit: Matcher = (text, from) =>
  from === 0 && isDigit(at(text, 0)) ? { index: 0, length: 1 } : null;

/** `\$?\(\(?|\)\)?|\.\.|[{}[\];\\]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    const n = text[s + 1];
    if (c === "$" && n === "(") return { index: s, length: text[s + 2] === "(" ? 3 : 2 };
    if (c === "(" || c === ")") return { index: s, length: n === c ? 2 : 1 };
    if (c === "." && n === ".") return { index: s, length: 2 };
    if ("{}[];\\".includes(c)) return { index: s, length: 1 };
  }
  return null;
};

/** `(?:[1-9]\d*|0)(?:[.,]\d+)?\b` at `k`: the end, or -1. */
function numberAt(text: string, k: number): number {
  const c = at(text, k);
  if (!isDigit(c)) return -1;
  let e = k + 1;
  if (c !== 0x30) while (isDigit(at(text, e))) e++;
  const p = at(text, e);
  if ((p === 0x2e || p === 0x2c) && isDigit(at(text, e + 1))) {
    let f = e + 2;
    while (isDigit(at(text, f))) f++;
    if (!isWord(at(text, f))) return f;
  }
  // without the fraction, `\b` before a `.` or `,` holds
  return isWord(at(text, e)) ? -1 : e;
}

/** `(^|\s)(?:[1-9]\d*|0)(?:[.,]\d+)?\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (i === 0) {
      const e = numberAt(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    if (isSpace(text.charCodeAt(i))) {
      const e = numberAt(text, i + 1);
      if (e >= 0) return { index: i + 1, length: e - i - 1 };
    }
  }
  return null;
};

// The patterns, shared as Prism shares them (prism-bash.js copies Bash's token types into
// command substitutions by reference).
const commandAfterHeredoc: Pattern = {
  match: commandAfterHeredocMatch,
  alias: "punctuation",
  // Bash itself, set below
};

const entity: Pattern = { match: entityMatch };

const variables: Pattern[] = [
  {
    match: arithmetic,
    greedy: true,
    inside: {
      variable: [{ match: arithmeticClose }, { match: arithmeticOpen }],
      number: { match: arithmeticNumber },
      operator: { match: arithmeticOperator },
      punctuation: { match: arithmeticPunctuation },
    },
  },
  // the inside is filled in below, from Bash's token types
  { match: substitution, greedy: true },
  {
    match: braceExpansion,
    greedy: true,
    inside: {
      operator: { match: braceOperator },
      punctuation: { match: bracket },
      environment: { match: braceEnvironment, alias: "constant" },
    },
  },
  { match: simpleVariable },
];

const insideString: Grammar = {
  bash: commandAfterHeredoc,
  environment: { match: dollarEnvironment, alias: "constant" },
  variable: variables,
  entity,
};

export const bash: Grammar = {
  shebang: { match: shebang, alias: "important" },
  comment: { match: comment },
  "function-name": [
    { match: functionName, alias: "function" },
    { match: functionNameParens, alias: "function" },
  ],
  "for-or-select": { match: forOrSelect, alias: "variable" },
  "assign-left": {
    match: assignLeft,
    alias: "variable",
    inside: { environment: { match: assignedEnvironment, alias: "constant" } },
  },
  parameter: { match: parameter, alias: "variable" },
  string: [
    { match: heredoc(false), greedy: true, inside: insideString },
    { match: heredoc(true), greedy: true, inside: { bash: commandAfterHeredoc } },
    { match: doubleQuoted, greedy: true, inside: insideString },
    { match: singleQuoted, greedy: true },
    { match: ansiQuoted, greedy: true, inside: { entity } },
  ],
  environment: { match: environment, alias: "constant" },
  variable: variables,
  function: { match: afterDelimiter(commandWord(byFirst(FUNCTIONS))) },
  keyword: { match: afterDelimiter(commandWord(byFirst(KEYWORDS))) },
  builtin: { match: afterDelimiter(commandWord(byFirst(BUILTINS))), alias: "class-name" },
  boolean: { match: afterDelimiter(commandWord(byFirst(["false", "true"]))) },
  "file-descriptor": { match: fileDescriptor, alias: "important" },
  operator: {
    match: operator,
    inside: { "file-descriptor": { match: leadingDigit, alias: "important" } },
  },
  punctuation: { match: punctuation },
  number: { match: number },
};

commandAfterHeredoc.inside = bash;

// Patterns in command substitution: its delimiters, then Bash's token types (not the shebang
// or the variables).
const substitutionInside: Grammar = {
  variable: { match: substitutionDelimiter },
};
for (const type of [
  "comment",
  "function-name",
  "for-or-select",
  "assign-left",
  "parameter",
  "string",
  "environment",
  "function",
  "keyword",
  "builtin",
  "boolean",
  "file-descriptor",
  "operator",
  "punctuation",
  "number",
]) {
  substitutionInside[type] = bash[type];
}
variables[1]!.inside = substitutionInside;

export const definition: LanguageDefinition = { prism: "bash", grammar: bash };
