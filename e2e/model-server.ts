import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Stand-in for Hugging Face, to serve a model's pinned files from disk. It is a real HTTPS server that
 * Chromium reaches through host-resolver rules, so TLS, CORS and the redirect
 * from huggingface.co to a separate CDN host behave like the real thing. (Playwright's
 * route.fulfill cannot be used: Chromium's DevTools pipe rejects bodies over 100 MB.)
 */
export type Tamper = (path: string, body: Buffer<ArrayBuffer>) => Buffer<ArrayBuffer>;

export async function startModelServer(
  fixtureDir: string,
  repo: string,
  revision: string,
  tamper: () => Tamper | undefined = () => undefined,
): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "pii-lens-e2e-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
    ].concat(["-subj", "/CN=huggingface.co"]),
    { stdio: "ignore" },
  );
  const marker = `/${repo}/resolve/${revision}/`;
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const host = req.headers.host ?? "";
    const path = (req.url ?? "").split("?")[0] ?? "";
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "content-range",
    };
    const isCdn = host.endsWith(".hf.co");
    const hub = path.includes(marker);
    const cdn = /^\/blob\/(.*)$/.exec(path);
    const file = hub ? path.slice(path.indexOf(marker) + marker.length) : (cdn?.[1] ?? "");
    if (!isCdn && hub && file.startsWith("onnx/")) {
      // Like the real hub: large files redirect to a CDN host.
      res.writeHead(302, { ...cors, location: `https://us.aws.cdn.hf.co/blob/${file}` });
      res.end();
      return;
    }
    try {
      let body = readFileSync(join(fixtureDir, file));
      body = tamper()?.(file, body) ?? body;
      const type = { ...cors, "content-type": "application/octet-stream" };
      // The library asks for one byte to learn the size.
      if (req.headers.range === "bytes=0-0") {
        res.writeHead(206, { ...type, "content-range": `bytes 0-0/${String(body.length)}` });
        res.end(body.subarray(0, 1));
        return;
      }
      res.writeHead(200, { ...type, "content-length": String(body.length) });
      res.end(body);
    } catch {
      res.writeHead(404, cors).end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return typeof address === "object" && address ? address.port : 0;
}

/** Browser options that send the model hosts to the server on `port`. */
export const modelHostsAt = (port: number) => ({
  ignoreHTTPSErrors: true,
  launchOptions: {
    args: [
      `--host-resolver-rules=MAP huggingface.co 127.0.0.1:${String(port)}, MAP *.hf.co 127.0.0.1:${String(port)}`,
    ],
  },
});
