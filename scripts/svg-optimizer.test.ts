import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

test("Astro's SVG optimizer can inline CSS through the patched selector stack", () => {
  const webRequire = createRequire(
    new URL("../apps/web/package.json", import.meta.url),
  );
  const astroRequire = createRequire(webRequire.resolve("astro/package.json"));
  const { optimize } = astroRequire("svgo") as {
    optimize: (svg: string, options: { plugins: string[] }) => { data: string };
  };
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>g > .shape { fill: #ff0000 }</style><g><rect class="shape" width="5" height="5"/></g></svg>';
  const result = optimize(svg, {
    plugins: ["inlineStyles", "convertStyleToAttrs"],
  });
  assert.match(result.data, /fill="#ff0000"|fill="red"|fill="#f00"/);
});
