// Guard for code that erases a database or fills it with fake data: the
// database tests TRUNCATE every table, and `npm run db:seed:sample` adds
// placeholder outfits. Such code must never run against Supabase or any other
// real database.
//
// Two checks:
// 1. Before connecting: the URL, parsed exactly as the Postgres driver parses
//    it, must point at this computer (localhost / 127.0.0.1 / ::1), with no
//    host override in the query string (?host=... wins over the URL's host).
// 2. After connecting: Postgres itself must report a loopback address (or a
//    local socket). This catches an SSH tunnel or port-forward from localhost
//    to a remote server, which passes check 1.
import { parse } from "pg-connection-string";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Returns null when the URL is safe, otherwise the reason it is refused. */
export function refuseNonLocalUrl(url: string, name = "TEST_DATABASE_URL"): string | null {
  let parsed;
  try {
    parsed = parse(url);
  } catch {
    return `${name} is not a valid connection URL`;
  }
  const query = new URLSearchParams(url.split("?")[1] ?? "");
  for (const key of ["host", "hostaddr", "socket"]) {
    if (query.has(key)) return `${name} must not set ?${key}= (it overrides the host)`;
  }
  if (!parsed.host || !LOOPBACK_HOSTS.has(parsed.host.toLowerCase())) {
    return `${name} host is "${parsed.host ?? ""}", not localhost`;
  }
  return null;
}

/** `inet_server_addr()` as Postgres reports it: null for a Unix socket. */
export function refuseNonLoopbackServer(serverAddr: string | null): string | null {
  if (serverAddr === null) return null;
  const addr = serverAddr.replace(/\/\d+$/, "");
  if (addr === "127.0.0.1" || addr === "::1" || addr.startsWith("127.") || addr === "::ffff:127.0.0.1") return null;
  return `the database server reports address ${addr}, not this computer (a tunnel to a remote database?)`;
}
