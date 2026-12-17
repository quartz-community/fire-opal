// keepalived configuration as Obsidian has it: prism-keepalived.js (nothing changes it, no hook).
// Token types in Obsidian's order. `comment` and `string` are greedy; the rest run on the text
// between the tokens before them.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `[#!].*` (greedy) */
const comment: Matcher = (text, from) => {
  const hash = nextOccurrence(text, "#", from);
  const bang = nextOccurrence(text, "!", from);
  const s = hash < 0 ? bang : bang < 0 ? hash : Math.min(hash, bang);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * The end of a quoted string whose body starts at `k` (after the opening quote `q`):
 * `(?:\\(?:\r\n|[\s\S])|[^q\\\r\n])*q`, or -1. A backslash takes any character (`\r\n` as one); an
 * unescaped `\r` or `\n` ends the string unclosed, U+2028 and U+2029 don't. No choice the loop
 * could give back puts a quote after it, so the first way through decides.
 */
function stringEnd(text: string, k: number, q: number, name: string): number {
  return memoized(memo(text, name), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === q) return { done: i + 1 };
    if (c === 0x5c) {
      if (i + 1 >= text.length) return { done: -1 };
      return text.charCodeAt(i + 1) === 0x0d && text.charCodeAt(i + 2) === 0x0a ? i + 3 : i + 2;
    }
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return i + 1;
  });
}

/**
 * `(^|[^\\])(?:"…"|'…')` (greedy): a quote at the start of the text, or after a character that
 * isn't a backslash (from `from` on), whose string closes.
 */
const string: Matcher = (text, from) => {
  const first = from === 0 ? 0 : from + 1;
  let dq = nextOccurrence(text, '"', first);
  let sq = nextOccurrence(text, "'", first);
  while (dq >= 0 || sq >= 0) {
    const double = sq < 0 || (dq >= 0 && dq < sq);
    const q = double ? dq : sq;
    if (q === 0 || text.charCodeAt(q - 1) !== 0x5c) {
      const end = double
        ? stringEnd(text, q + 1, 0x22, "keepalived-dq")
        : stringEnd(text, q + 1, 0x27, "keepalived-sq");
      if (end >= 0) return { index: q, length: end - q };
    }
    if (double) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

// `ip`: Prism's IPv4/IPv6 regex. Every piece of it but the quantifiers' counts has one way to
// match (below), so each alternative is a short list of ends, tried in the regex's order.

/** `[\da-f]` with the `i` flag (no `u`: only ASCII letters fold) */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/**
 * `[\da-f]{1,4}` at `i`: the end of the run of hex digits there if it has one to four, else -1.
 * Whatever follows the quantifier in the regex (`:`, `/`, `\b`) fails on a hex digit, so it never
 * succeeds with fewer than the whole run.
 */
function hex4(text: string, i: number): number {
  let e = i;
  while (e < text.length && e - i <= 4 && isHex(text.charCodeAt(e))) e++;
  return e === i || e - i > 4 ? -1 : e;
}

/** `[\da-f]{1,4}:` at `i`: its end, or -1. */
function group(text: string, i: number): number {
  const e = hex4(text, i);
  return e >= 0 && text.charCodeAt(e) === 0x3a ? e + 1 : -1;
}

/**
 * The positions after 0, 1, … `max` groups from `i` (as many as there are): `(?:…){a,b}` tries
 * them from the most down to `a`.
 */
function groups(text: string, i: number, max: number): number[] {
  const out = [i];
  for (let k = 0; k < max; k++) {
    const e = group(text, out[k]!);
    if (e < 0) break;
    out.push(e);
  }
  return out;
}

/** The position after exactly `n` groups from `i`, or -1. */
function groupsExactly(text: string, i: number, n: number): number {
  for (let k = 0; k < n && i >= 0; k++) i = group(text, i);
  return i;
}

/**
 * `25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d` at `i`: the end of the run of digits there if the whole
 * run is an octet, else -1 (`.`, `/`, `:` and `\b` after it all fail on a digit).
 */
function octet(text: string, i: number): number {
  let e = i;
  while (e < text.length && e - i <= 3 && isDigit(text.charCodeAt(e))) e++;
  const n = e - i;
  if (n === 1) return e;
  const a = text.charCodeAt(i);
  if (n === 2) return a !== 0x30 ? e : -1;
  if (n !== 3) return -1;
  const b = text.charCodeAt(i + 1);
  if (a === 0x31) return e;
  if (a !== 0x32) return -1;
  if (b <= 0x34) return e;
  return b === 0x35 && text.charCodeAt(i + 2) <= 0x35 ? e : -1;
}

/** `(?:(?:octet)\.){3}(?:octet)` at `i`: its end, or -1. */
function ipv4(text: string, i: number): number {
  for (let k = 0; k < 3; k++) {
    const e = i >= 0 ? octet(text, i) : -1;
    if (e < 0 || text.charCodeAt(e) !== 0x2e) return -1;
    i = e + 1;
  }
  return octet(text, i);
}

/**
 * `(?:\/\d{1,max})?\b` after an address ending at `e`: the end, or -1. The suffix needs its whole
 * run of digits (one to `max`) and a non-word character after it; without it, `\b` at `e`.
 */
function suffix(text: string, e: number, max: number): number {
  if (e < 0) return -1;
  if (text.charCodeAt(e) === 0x2f) {
    let k = e + 1;
    while (k < text.length && k - e - 1 <= max && isDigit(text.charCodeAt(k))) k++;
    const n = k - e - 1;
    if (n >= 1 && n <= max && !isWord(at(text, k))) return k;
  }
  return isBoundary(text, e) ? e : -1;
}

const COLON = 0x3a;

/** `g{n}:g{0,m}h` at `i` (alternatives 2 to 6): the end, or -1. */
function compressed(text: string, i: number, n: number, m: number): number {
  const c = groupsExactly(text, i, n);
  if (c < 0 || text.charCodeAt(c) !== COLON) return -1;
  const after = groups(text, c + 1, m);
  for (let k = after.length - 1; k >= 0; k--) {
    const end = suffix(text, hex4(text, after[k]!), 3);
    if (end >= 0) return end;
  }
  return -1;
}

/** `g{0,max}` from `i`, then `tail` (an ipv4 or an `h`): the first end, most groups first. */
function thenTail(text: string, i: number, max: number, tail: (t: string, j: number) => number) {
  const after = groups(text, i, max);
  for (let k = after.length - 1; k >= 0; k--) {
    const end = suffix(text, tail(text, after[k]!), 3);
    if (end >= 0) return end;
  }
  return -1;
}

/** The regex at `s` (after its `\b`): the end of the match, or -1. */
function ipAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const colons = c === COLON && text.charCodeAt(s + 1) === COLON;
  let end: number;
  if (c !== COLON) {
    // g{7}h
    const c6 = groupsExactly(text, s, 6);
    const c7 = c6 >= 0 ? group(text, c6) : -1;
    if (c7 >= 0 && (end = suffix(text, hex4(text, c7), 3)) >= 0) return end;
    // g{6}:h
    if (c6 >= 0 && text.charCodeAt(c6) === COLON) {
      if ((end = suffix(text, hex4(text, c6 + 1), 3)) >= 0) return end;
    }
    for (const [n, m] of [
      [5, 1],
      [4, 2],
      [3, 3],
      [2, 4],
    ] as const) {
      if ((end = compressed(text, s, n, m)) >= 0) return end;
    }
    // g{6}ipv4
    if (c6 >= 0 && (end = suffix(text, ipv4(text, c6), 3)) >= 0) return end;
  }
  // g{0,5}:ipv4
  {
    const after = groups(text, s, 5);
    for (let k = after.length - 1; k >= 0; k--) {
      const p = after[k]!;
      if (text.charCodeAt(p) !== COLON) continue;
      if ((end = suffix(text, ipv4(text, p + 1), 3)) >= 0) return end;
    }
  }
  // ::g{0,5}ipv4
  if (colons && (end = thenTail(text, s + 2, 5, ipv4)) >= 0) return end;
  // h::g{0,5}h
  if (c !== COLON) {
    const h = hex4(text, s);
    if (h >= 0 && text.charCodeAt(h) === COLON && text.charCodeAt(h + 1) === COLON) {
      if ((end = thenTail(text, h + 2, 5, hex4)) >= 0) return end;
    }
  }
  // ::g{0,6}h
  if (colons && (end = thenTail(text, s + 2, 6, hex4)) >= 0) return end;
  // g{1,7}:
  if (c !== COLON) {
    const after = groups(text, s, 7);
    for (let k = after.length - 1; k >= 1; k--) {
      const p = after[k]!;
      if (text.charCodeAt(p) === COLON && (end = suffix(text, p + 1, 3)) >= 0) return end;
    }
  }
  // ipv4(?:\/\d{1,2})?
  return suffix(text, ipv4(text, s), 2);
}

/**
 * `\b(?:…)\b` (`i`): its leftmost match. Every alternative starts with a hex digit (at a word
 * start) or `:` (after a word character, for the `\b`).
 */
const ip: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === COLON) {
      if (isWord(at(text, s - 1))) {
        const end = ipAt(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (isHex(c) && !isWord(at(text, s - 1))) {
      const end = ipAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
    // past the word: no `\b` inside it
    while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** The end of `(?:[^S\s]+S)*[^S\s]*` from `k` (`S` the separator). */
function pathEnd(text: string, k: number, sep: number): number {
  for (;;) {
    let e = k;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (c === sep || isSpace(c)) break;
      e++;
    }
    if (e > k && text.charCodeAt(e) === sep) k = e + 1;
    else return e;
  }
}

function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/**
 * `(\s)\/(?:[^\/\s]+\/)*[^\/\s]*|\b[a-zA-Z]:\\(?:[^\\\s]+\\)*[^\\\s]*`: a `/` after whitespace (the
 * lookbehind group, removed), or a drive letter, `:\` (the second alternative has no group 1: nothing
 * is removed).
 */
const path: Matcher = (text, from) => {
  let slash = nextOccurrence(text, "/", from + 1);
  let drive = nextOccurrence(text, ":\\", from + 1);
  while (slash >= 0 || drive >= 0) {
    if (slash >= 0 && (drive < 0 || slash < drive)) {
      if (isSpace(text.charCodeAt(slash - 1))) {
        const end = pathEnd(text, slash + 1, 0x2f);
        return { index: slash, length: end - slash };
      }
      slash = nextOccurrence(text, "/", slash + 1);
    } else {
      const p = drive - 1;
      if (isLetter(text.charCodeAt(p)) && !isWord(at(text, p - 1))) {
        const end = pathEnd(text, drive + 2, 0x5c);
        return { index: p, length: end - p };
      }
      drive = nextOccurrence(text, ":\\", drive + 1);
    }
  }
  return null;
};

/** `\$\{?\w+\}?`: `${` without a word character after it is none (`\{?` gives it back). */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    let k = s + 1;
    if (text.charCodeAt(k) === 0x7b) k++;
    if (!isWord(at(text, k))) continue;
    while (k < text.length && isWord(text.charCodeAt(k))) k++;
    if (text.charCodeAt(k) === 0x7d) k++;
    return { index: s, length: k - s };
  }
  return null;
};

/** `[\w-]` */
function isWordOrDash(c: number): boolean {
  return isWord(c) || c === 0x2d;
}

/** The end of the run of `[\w-]` at `i`. */
function runEnd(text: string, i: number): number {
  while (i < text.length && isWordOrDash(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `[\w-]+@[\w-]+(?:\.[\w-]{2,3}){1,2}`: `[\w-]+` can't take `@` or `.`, so the local part is the
 * run before an `@` and the domain the run after it, then `.` and two or three characters, once
 * more if a `.` follows those (when the first took three of a longer run, nothing follows).
 */
const email: Matcher = (text, from) => {
  for (let a = text.indexOf("@", from); a >= 0; a = text.indexOf("@", a + 1)) {
    let b = a;
    while (b > from && isWordOrDash(text.charCodeAt(b - 1))) b--;
    if (b === a) continue;
    const d = runEnd(text, a + 1);
    if (d === a + 1 || text.charCodeAt(d) !== 0x2e) continue;
    const r = runEnd(text, d + 1) - (d + 1);
    if (r < 2) continue;
    let end = d + 1 + Math.min(3, r);
    if (text.charCodeAt(end) === 0x2e) {
      const r2 = runEnd(text, end + 1) - (end + 1);
      if (r2 >= 2) end += 1 + Math.min(3, r2);
    }
    return { index: b, length: end - b };
  }
  return null;
};

/** `@\^?[\w-]+`: `@^` without `[\w-]` after it is none (`\^?` gives the `^` back). */
const conditional: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    const k = text.charCodeAt(s + 1) === 0x5e ? s + 2 : s + 1;
    const e = runEnd(text, k);
    if (e > k) return { index: s, length: e - s };
  }
  return null;
};

// `property`: Prism's list with its groups and classes written out, except the words with a
// character that isn't `\w` in them (below). Every one ends at `\b`, and no word is a prefix of
// another that ends where a `\b` holds, so the regex matches at a word start exactly when the whole
// run of `\w` there is one of them, whatever order it tries them in.
export const PROPERTY_WORDS: readonly string[] = [
  "BFD_CHECK",
  "DNS_CHECK",
  "FILE_CHECK",
  "HTTP_GET",
  "MISC_CHECK",
  "NAME",
  "PING_CHECK",
  "SCRIPTS",
  "SMTP_CHECK",
  "SSL",
  "SSL_GET",
  "TCP_CHECK",
  "UDP_CHECK",
  "accept",
  "advert_int",
  "alpha",
  "auth_pass",
  "auth_type",
  "authentication",
  "bfd_cpu_affinity",
  "bfd_instance",
  "bfd_no_swap",
  "bfd_priority",
  "bfd_process_name",
  "bfd_rlimit_rttime",
  "bfd_rt_priority",
  "bind_if",
  "bind_port",
  "bindto",
  "ca",
  "certificate",
  "check_unicast_src",
  "checker",
  "checker_cpu_affinity",
  "checker_log_all_failures",
  "checker_no_swap",
  "checker_priority",
  "checker_rlimit_rttime",
  "checker_rt_priority",
  "child_wait_time",
  "connect_ip",
  "connect_port",
  "connect_timeout",
  "dbus_service_name",
  "debug",
  "default_interface",
  "delay",
  "delay_before_retry",
  "delay_loop",
  "digest",
  "dont_track_primary",
  "dynamic",
  "dynamic_interfaces",
  "enable_dbus",
  "enable_script_security",
  "enable_sni",
  "enable_snmp_checker",
  "enable_snmp_rfc",
  "enable_snmp_rfcv2",
  "enable_snmp_rfcv3",
  "enable_snmp_vrrp",
  "enable_traps",
  "end",
  "fall",
  "fast_recovery",
  "file",
  "fork_delay",
  "full_command",
  "fwmark",
  "garp_group",
  "garp_interval",
  "garp_lower_prio_delay",
  "garp_lower_prio_repeat",
  "garp_master_delay",
  "garp_master_refresh",
  "garp_master_refresh_repeat",
  "garp_master_repeat",
  "global_defs",
  "global_tracking",
  "gna_interval",
  "group",
  "ha_suspend",
  "hashed",
  "helo_name",
  "higher_prio_send_advert",
  "hoplimit",
  "http_protocol",
  "hysteresis",
  "idle_tx",
  "include",
  "inhibit_on_failure",
  "init_fail",
  "init_file",
  "instance",
  "interface",
  "interfaces",
  "interval",
  "ip_family",
  "ipvs_process_name",
  "kernel_rx_buf_size",
  "key",
  "linkbeat_interfaces",
  "linkbeat_use_polling",
  "log_all_failures",
  "log_unknown_vrids",
  "lower_prio_no_advert",
  "lthreshold",
  "lvs_flush",
  "lvs_flush_onstop",
  "lvs_method",
  "lvs_netlink_cmd_rcv_bufs",
  "lvs_netlink_cmd_rcv_bufs_force",
  "lvs_netlink_monitor_rcv_bufs",
  "lvs_netlink_monitor_rcv_bufs_force",
  "lvs_notify_fifo",
  "lvs_notify_fifo_script",
  "lvs_sched",
  "lvs_sync_daemon",
  "max_auto_priority",
  "max_hops",
  "mcast_src_ip",
  "min_auto_priority_delay",
  "min_rx",
  "min_tx",
  "misc_dynamic",
  "misc_path",
  "misc_timeout",
  "multiplier",
  "name",
  "namespace_with_ipsets",
  "native_ipv6",
  "neighbor_ip",
  "net_namespace",
  "net_namespace_ipvs",
  "nftables",
  "nftables_counters",
  "nftables_ifindex",
  "nftables_priority",
  "no_accept",
  "no_checker_emails",
  "no_email_faults",
  "nopreempt",
  "notification_email",
  "notification_email_from",
  "notify",
  "notify_backup",
  "notify_deleted",
  "notify_down",
  "notify_fault",
  "notify_fifo",
  "notify_fifo_script",
  "notify_master",
  "notify_master_rx_lower_pri",
  "notify_priority_changes",
  "notify_stop",
  "notify_up",
  "old_unicast_checksum",
  "omega",
  "ops",
  "param_match",
  "passive",
  "password",
  "path",
  "persistence_engine",
  "persistence_granularity",
  "persistence_timeout",
  "preempt",
  "preempt_delay",
  "priority",
  "process",
  "process_monitor_rcv_bufs",
  "process_monitor_rcv_bufs_force",
  "process_name",
  "process_names",
  "promote_secondaries",
  "protocol",
  "proxy_arp",
  "proxy_arp_pvlan",
  "quorum",
  "quorum_down",
  "quorum_max",
  "quorum_up",
  "random_seed",
  "real_server",
  "regex",
  "regex_max_offset",
  "regex_min_offset",
  "regex_no_match",
  "regex_options",
  "regex_stack",
  "reload_repeat",
  "reload_time_file",
  "require_reply",
  "retry",
  "rise",
  "router_id",
  "rs_init_notifies",
  "script",
  "script_user",
  "shutdown_script",
  "shutdown_script_timeout",
  "skip_check_adv_addr",
  "smtp_alert",
  "smtp_alert_checker",
  "smtp_alert_vrrp",
  "smtp_connect_timeout",
  "smtp_helo_name",
  "smtp_server",
  "snmp_socket",
  "sorry_server",
  "sorry_server_inhibit",
  "sorry_server_lvs_method",
  "source_ip",
  "start",
  "startup_script",
  "startup_script_timeout",
  "state",
  "static_ipaddress",
  "static_routes",
  "static_rules",
  "status_code",
  "step",
  "strict_mode",
  "sync_group_tracking_weight",
  "terminate_delay",
  "timeout",
  "track_bfd",
  "track_file",
  "track_group",
  "track_interface",
  "track_process",
  "track_script",
  "track_src_ip",
  "ttl",
  "type",
  "umask",
  "unicast_peer",
  "unicast_src_ip",
  "unicast_ttl",
  "url",
  "use_ipvlan",
  "use_pid_dir",
  "use_vmac",
  "user",
  "uthreshold",
  "val1",
  "val2",
  "val3",
  "version",
  "virtual_ipaddress",
  "virtual_ipaddress_excluded",
  "virtual_router_id",
  "virtual_routes",
  "virtual_rules",
  "virtual_server",
  "virtual_server_group",
  "virtualhost",
  "vmac_xmit_base",
  "vrrp",
  "vrrp_check_unicast_src",
  "vrrp_cpu_affinity",
  "vrrp_garp_interval",
  "vrrp_garp_lower_prio_delay",
  "vrrp_garp_lower_prio_repeat",
  "vrrp_garp_master_delay",
  "vrrp_garp_master_refresh",
  "vrrp_garp_master_refresh_repeat",
  "vrrp_garp_master_repeat",
  "vrrp_gna_interval",
  "vrrp_higher_prio_send_advert",
  "vrrp_instance",
  "vrrp_ipsets",
  "vrrp_iptables",
  "vrrp_lower_prio_no_advert",
  "vrrp_mcast_group4",
  "vrrp_mcast_group6",
  "vrrp_min_garp",
  "vrrp_netlink_cmd_rcv_bufs",
  "vrrp_netlink_cmd_rcv_bufs_force",
  "vrrp_netlink_monitor_rcv_bufs",
  "vrrp_netlink_monitor_rcv_bufs_force",
  "vrrp_no_swap",
  "vrrp_notify_fifo",
  "vrrp_notify_fifo_script",
  "vrrp_notify_priority_changes",
  "vrrp_priority",
  "vrrp_process_name",
  "vrrp_rlimit_rttime",
  "vrrp_rt_priority",
  "vrrp_rx_bufs_multiplier",
  "vrrp_rx_bufs_policy",
  "vrrp_script",
  "vrrp_skip_check_adv_addr",
  "vrrp_startup_delay",
  "vrrp_strict",
  "vrrp_sync_group",
  "vrrp_track_process",
  "vrrp_version",
  "warmup",
  "weight",
];
const PROPERTIES = new Set(PROPERTY_WORDS);
const PROPERTY_LONGEST = Math.max(...PROPERTY_WORDS.map((w) => w.length));

/**
 * The words with a non-word character: `flag-[123]`, `mh-fallback`, `mh-port`, `sh-fallback`,
 * `sh-port` (the run is `flag`, `mh` or `sh`, none of them a property), and `keepalived.conf`,
 * whose `.` is any character but a line terminator (a word character too: `keepalived_conf`).
 * The end of the match at word start `s` whose run of `\w` ends at `e`, or -1.
 */
function specialProperty(text: string, s: number, e: number): number {
  const run = e - s;
  if (run === 4 && text.startsWith("flag-", s)) {
    const d = at(text, e + 1);
    if (d >= 0x31 && d <= 0x33 && !isWord(at(text, e + 2))) return e + 2;
  } else if (run === 2 && (text.startsWith("mh-", s) || text.startsWith("sh-", s))) {
    if (text.startsWith("fallback", e + 1) && !isWord(at(text, e + 9))) return e + 9;
    if (text.startsWith("port", e + 1) && !isWord(at(text, e + 5))) return e + 5;
  } else if (run >= 10 && text.startsWith("keepalived", s)) {
    const d = at(text, s + 10);
    if (d >= 0 && !isLineTerminator(d) && text.startsWith("conf", s + 11)) {
      if (!isWord(at(text, s + 15))) return s + 15;
    }
  }
  return -1;
}

/** `\b(?:…)\b`: the property list. */
const property: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (!isWord(at(text, s - 1))) {
      const run = e - s;
      if (run <= PROPERTY_LONGEST && PROPERTIES.has(text.slice(s, e)))
        return { index: s, length: run };
      if (run === 2 || run === 4 || run >= 10) {
        const end = specialProperty(text, s, e);
        if (end >= 0) return { index: s, length: end - s };
      }
    }
    s = e;
  }
  return null;
};

export const CONSTANT_WORDS = [
  "A",
  "AAAA",
  "AH",
  "BACKUP",
  "CNAME",
  "DR",
  "MASTER",
  "MX",
  "NAT",
  "NS",
  "PASS",
  "SCTP",
  "SOA",
  "TCP",
  "TUN",
  "TXT",
  "UDP",
  "dh",
  "fo",
  "lblc",
  "lblcr",
  "lc",
  "mh",
  "nq",
  "ovf",
  "rr",
  "sed",
  "sh",
  "wlc",
  "wrr",
];
const CONSTANTS = new Set(CONSTANT_WORDS);

/** `\b(?:A|AAAA|…|wrr)\b`: all whole words, so a lookup of the run of `\w`. */
const constant: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e - s <= 6 && !isWord(at(text, s - 1)) && CONSTANTS.has(text.slice(s, e)))
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `-?\d+(?:\.\d+)?` at `c`: its end, or -1. */
function numberEnd(text: string, c: number): number {
  let k = text.charCodeAt(c) === 0x2d ? c + 1 : c;
  if (!isDigit(at(text, k))) return -1;
  while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  if (text.charCodeAt(k) === 0x2e && isDigit(at(text, k + 1))) {
    k += 2;
    while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  }
  return k;
}

/**
 * `(^|[^\w.-])-?\d+(?:\.\d+)?`: at the start of the text, or after a character that is none of
 * `\w . -` (from `from` on). In the regex's order of starts, as the cores come in order.
 */
const number: Matcher = (text, from) => {
  const first = from === 0 ? 0 : from + 1;
  // a core starts at a digit or at a `-` before one: from digit to digit
  for (let d = first; d < text.length; d++) {
    if (!isDigit(text.charCodeAt(d))) continue;
    const c = d - 1 >= first && text.charCodeAt(d - 1) === 0x2d ? d - 1 : d;
    if (c === 0 || !isNumberBefore(text.charCodeAt(c - 1)))
      return { index: c, length: numberEnd(text, c) - c };
    // the rest of the word: each digit in it comes after a word character
    while (d + 1 < text.length && isWord(text.charCodeAt(d + 1))) d++;
  }
  return null;
};

/** `[\w.-]`: what can't come before a number. */
function isNumberBefore(c: number): boolean {
  return isWordOrDash(c) || c === 0x2e;
}

export const keepalived: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  ip: { match: ip, alias: "number" },
  path: { match: path, alias: "string" },
  variable: { match: variable },
  email: { match: email, alias: "string" },
  "conditional-configuration": { match: conditional, alias: "variable" },
  operator: { match: oneOf("=") },
  property: { match: property },
  constant: { match: constant },
  number: { match: number },
  boolean: { match: words(["false", "no", "off", "on", "true", "yes"]) },
  punctuation: { match: oneOf("{}") },
};

export const definition: LanguageDefinition = { prism: "keepalived", grammar: keepalived };
