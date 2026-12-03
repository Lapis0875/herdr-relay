import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { ControlServer, mintToken } from "../../../src/hosts/control.ts";

async function withServer(
  run: (
    server: ControlServer,
    rejected: [string | null, string][],
    connect: (line: unknown) => Promise<void>,
  ) => Promise<void>,
): Promise<void> {
  const rejected: [string | null, string][] = [];
  const server = ControlServer.listen({ log: () => {}, rejected: (folder, reason) => rejected.push([folder, reason]) });
  const connections: Deno.TcpConn[] = [];
  try {
    await run(server, rejected, async (line) => {
      const conn = await Deno.connect({ hostname: "127.0.0.1", port: server.port });
      connections.push(conn);
      const bytes = new TextEncoder().encode(JSON.stringify(line) + "\n");
      for (let offset = 0; offset < bytes.length;) offset += await conn.write(bytes.subarray(offset));
    });
  } finally {
    for (const conn of connections) conn.close();
    server.close();
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!condition() && Date.now() < deadline) await delay(10);
  assert(condition(), "control callback did not arrive");
}

function expectation(accepted: () => void = () => {}) {
  return {
    folder: "safe",
    pid: 1234,
    accepted: () => {
      accepted();
      return { message() {}, invalid() {}, closed() {} };
    },
  };
}

Deno.test("invalid first line cannot charge its claimed pid", async () => {
  await withServer(async (server, rejected, connect) => {
    server.expect(mintToken(), expectation());
    await connect({ t: "not-hello", pid: 1234 });
    await waitFor(() => rejected.length === 1);
    assertEquals(rejected, [[null, "first line is not a valid hello"]]);
  });
});

Deno.test("unknown token cannot charge its claimed host", async () => {
  await withServer(async (server, rejected, connect) => {
    server.expect(mintToken(), expectation());
    await connect({ t: "hello", token: mintToken(), folder: "safe", pid: 1234 });
    await waitFor(() => rejected.length === 1);
    assertEquals(rejected, [[null, "unknown token"]]);
  });
});

Deno.test("reusing an accepted token is charged to its owner", async () => {
  await withServer(async (server, rejected, connect) => {
    const token = mintToken();
    let accepted = 0;
    server.expect(token, expectation(() => accepted++));
    const hello = { t: "hello", token, folder: "safe", pid: 1234 };
    await connect(hello);
    await waitFor(() => accepted === 1);
    assertEquals(rejected, []);
    await connect(hello);
    await waitFor(() => rejected.length === 1);
    assertEquals(rejected, [["safe", "token already used"]]);
    assertEquals(accepted, 1);
  });
});

Deno.test("a revoked token is charged to its owner", async () => {
  await withServer(async (server, rejected, connect) => {
    const token = mintToken();
    const revoke = server.expect(token, expectation());
    revoke();
    await connect({ t: "hello", token, folder: "safe", pid: 1234 });
    await waitFor(() => rejected.length === 1);
    assertEquals(rejected, [["safe", "token already used"]]);
  });
});

Deno.test("a token with mismatched host claims is charged to its owner", async () => {
  await withServer(async (server, rejected, connect) => {
    for (const claims of [{ folder: "other", pid: 1234 }, { folder: "safe", pid: 4321 }]) {
      const token = mintToken();
      server.expect(token, expectation());
      await connect({ t: "hello", token, ...claims });
      const count = claims.folder === "other" ? 1 : 2;
      await waitFor(() => rejected.length === count);
      assertEquals(rejected[count - 1][0], "safe");
      assert(rejected[count - 1][1].startsWith("hello claims"));
    }
  });
});
