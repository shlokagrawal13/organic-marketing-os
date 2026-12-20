import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { once } from "node:events";
import { physicalMediaRead } from "../scripts/physical-media-fixture.mjs";

test("physical media reads use independent connections and enforce all access statuses", async () => {
  const sockets = new Set();
  const cookies: string[] = [];
  const server = createServer((req, res) => {
    sockets.add(req.socket);
    cookies.push(req.headers.cookie || "");
    res.writeHead(Number(req.url!.slice(1)));
    res.end("synthetic");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const root = "http://127.0.0.1:" + address.port + "/";
    const owned = await physicalMediaRead(
      "source owner",
      root + "200",
      200,
      "owner",
    );
    assert.equal(await owned.text(), "synthetic");
    for (const status of [401, 404, 403]) {
      const denied = await physicalMediaRead(
        "denied",
        root + status,
        status,
        status === 404 ? "other" : undefined,
      );
      assert.equal(denied.bodyUsed, true);
    }
    await assert.rejects(
      physicalMediaRead("private object", root + "200", 403),
      /status 200, expected 403/,
    );
    assert.equal(sockets.size, 5);
    assert.deepEqual(cookies, ["owner", "", "other", "", ""]);
  } finally {
    server.close();
  }
});

test("media transport errors retain the stage without logging private values or replaying requests", async () => {
  for (const code of ["ECONNRESET", "private-key"]) {
    let calls = 0;
    await assert.rejects(
      physicalMediaRead(
        "video owner",
        "http://example.invalid/private-key",
        200,
        "secret",
        async () => {
          calls++;
          throw Object.assign(new Error("secret"), { cause: { code } });
        },
      ),
      {
        message:
          "Physical media video owner read failed (" +
          (code === "ECONNRESET" ? code : "transport") +
          ")",
      },
    );
    assert.equal(calls, 1);
  }
});
