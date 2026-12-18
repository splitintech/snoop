// The opt-in download tool uses a pinned public address for each HTTPS request.
// No redirects, credentials from URLs, network shares or local app endpoints.
import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIPv4 } from "node:net";
export function publicIPv4(ip: string) {
  if (!isIPv4(ip)) return false;
  const [a = 0, b = 0, c = 0] = ip.split(".").map(Number);
  return !(
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export function validateAddress(url: string) {
  const addr = new URL(url);
  if (
    addr.protocol !== "https:" ||
    addr.port ||
    addr.username ||
    addr.password ||
    addr.hostname.startsWith("[") ||
    /(^|\.)local(host)?\.?$/i.test(addr.hostname) ||
    (isIPv4(addr.hostname) && !publicIPv4(addr.hostname))
  )
    throw new Error("Only public https:// URLs on port 443 are supported.");
  return addr;
}
export async function publicDownload(url: string, init: RequestInit): Promise<Response> {
  const addr = validateAddress(url);
  const { address } = await lookup(addr.hostname, { family: 4 });
  if (!publicIPv4(address)) throw new Error("Only a public IPv4 destination is allowed.");
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  return new Promise((resolve, reject) => {
    const req = get(
      {
        hostname: address,
        servername: addr.hostname,
        agent: false,
        path: addr.pathname + addr.search,
        headers: { ...headers, host: addr.hostname },
        signal: init.signal ?? undefined,
      },
      (res) => {
        const status = res.statusCode ?? 500;
        if (status !== 200) {
          res.destroy();
          reject(new Error("Download refused. HTTP " + status));
          return;
        }
        const buffers: Buffer[] = [];
        let length = 0;
        const limit = /\.midi?$/i.test(addr.pathname) ? 5 * 1024 * 1024 : 30 * 1024 * 1024;
        res.on("data", (data: Buffer) => {
          if ((length += data.length) > limit) {
            res.destroy(new Error("Download too large."));
            return;
          }
          buffers.push(data);
        });
        res.on("error", reject);
        res.on("end", () => resolve(new Response(new Uint8Array(Buffer.concat(buffers)), { status })));
      },
    );
    req.on("error", reject);
  });
}
