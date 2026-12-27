import { assertEquals, assertRejects } from "@std/assert";
import { herdrAppRunning } from "../../../src/herdr/version.ts";
import { TIMED_OUT_EXIT_CODE } from "../../../src/policy/mod.ts";

Deno.test("herdr-app status tells a Herdr that is too busy to answer from one that does not run", async () => {
  const env = { home: "/home", appHome: "/home/app", PATH: "/bin" };
  const answers = { 0: true, [TIMED_OUT_EXIT_CODE]: true, 2: false, 1: false };
  for (const [code, running] of Object.entries(answers)) {
    const result = { code: Number(code), stdout: "", stderr: "" };
    assertEquals(await herdrAppRunning(env, () => Promise.resolve(result)), running, `exit ${code}`);
  }
  await assertRejects(
    () => herdrAppRunning(env, () => Promise.reject(new Deno.errors.NotFound())),
    Deno.errors.NotFound,
  );
});
