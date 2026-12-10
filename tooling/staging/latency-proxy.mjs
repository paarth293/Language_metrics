/**
 * TCP proxy that adds network delay in front of the staging Postgres, so a
 * timing run feels the round trips production pays (~80 ms from a developer
 * machine to the Mumbai pooler; measured with a plain TCP connect).
 *
 *   node tooling/staging/latency-proxy.mjs [rttMs=80] [listen=55433] [target=55432]
 *
 * Then point DATABASE_URL at port 55433. Half the RTT is added each way and
 * chunk order is preserved, as on a real link.
 */
import net from "node:net";

const [rtt = "80", listen = "55433", target = "55432"] = process.argv.slice(2);
const oneWay = Number(rtt) / 2;

/** Forward src → dst, each chunk after `oneWay` ms, never reordering. */
function delayed(src, dst) {
  let tail = Promise.resolve();
  src.on("data", (chunk) => {
    const due = Date.now() + oneWay;
    tail = tail.then(() => new Promise((r) => setTimeout(r, Math.max(0, due - Date.now())))).then(() => {
      if (!dst.destroyed) dst.write(chunk);
    });
  });
  src.on("end", () => tail.then(() => dst.end()));
  src.on("error", () => dst.destroy());
}

net
  .createServer((client) => {
    const upstream = net.connect(Number(target), "127.0.0.1");
    delayed(client, upstream);
    delayed(upstream, client);
    upstream.on("error", () => client.destroy());
  })
  // "::" listens on IPv6 and IPv4 both. Bound to 127.0.0.1 only, a client
  // resolving "localhost" to ::1 first (Windows does) waited ~2 s per cold
  // connect before falling back, which polluted cold timings.
  .listen({ port: Number(listen), host: "::", ipv6Only: false }, () => console.log(`latency proxy :${listen} -> :${target}, +${rtt} ms RTT`));
