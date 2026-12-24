import { assertEquals, assertNotEquals } from "@std/assert";
import { serveShell, shellFile } from "../../../src/server/shell.ts";

Deno.test("shellFile classifies decoded paths once and rejects unsafe paths", () => {
  for (const path of ["/", "/pane/t1", "/pane/t1/", "/index.html", "/index%2ehtml"]) {
    assertEquals(shellFile(path, false), { rel: "index.html", page: true }, path);
  }
  for (
    const [path, rel] of [
      ["/app%2ejs", "app.js"],
      ["/%61pp.js", "app.js"],
      ["/sw%2ejs", "sw.js"],
    ]
  ) {
    assertEquals(shellFile(path, false), { rel, page: false }, path);
  }
  for (
    const path of [
      "/assets%2fx.svg",
      "/app%252ejs",
      "/pane%00x",
      "/a%5cb",
      "/pane//t1",
      "/%2e%2fapp.js",
      "/.env",
      "/dev/widgets",
      "/x.exe",
      "/%E0%A4%A",
    ]
  ) {
    assertEquals(shellFile(path, false), null, path);
  }
});

Deno.test("serveShell independently refuses non-page navigation", async () => {
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "shell-file-" });
  try {
    await Deno.mkdir(`${root}/dist`);
    await Deno.writeTextFile(`${root}/dist/app.js`, "app asset");
    for (const head of [false, true]) {
      const response = await serveShell(root, { rel: "app.js", page: false }, head, "navigate");
      assertEquals(response.status, 404, `head=${head}`);
      await response.body?.cancel();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("serveShell names each file's version, alike for GET and HEAD, and anew once the file changed", async () => {
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "shell-file-" });
  const app = `${root}/dist/app.js`;
  const etag = async (rel: string, head: boolean) => {
    const response = await serveShell(root, { rel, page: rel === "index.html" }, head, "read");
    await response.body?.cancel();
    return response.headers.get("etag");
  };
  try {
    await Deno.mkdir(`${root}/dist`);
    await Deno.writeTextFile(`${root}/index.html`, "page");
    await Deno.writeTextFile(app, "x".repeat(40));
    await Deno.utime(app, new Date(1_000), new Date(36_000));
    assertEquals(await etag("app.js", false), 'W/"14-rs0"');
    assertEquals(await etag("app.js", true), 'W/"14-rs0"');
    const page = await etag("index.html", false);
    assertNotEquals(page, null);
    assertEquals(await etag("index.html", true), page);
    // Rebuilt to the same size, then to another one within the same millisecond.
    await Deno.utime(app, new Date(1_000), new Date(36_001));
    assertEquals(await etag("app.js", true), 'W/"14-rs1"');
    await Deno.writeTextFile(app, "x".repeat(41));
    await Deno.utime(app, new Date(1_000), new Date(36_001));
    assertEquals(await etag("app.js", true), 'W/"15-rs1"');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
