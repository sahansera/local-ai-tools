import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchMcpRegistry,
  parseMcpRegistryMaxPages,
} from "./discover-mcp-registry.ts";
import { evaluateLmStudioCompatibility } from "../apps/web/src/lib/lmstudio-mcp.ts";

test("fetchMcpRegistry follows cursors, requests latest versions, and removes deleted entries", async () => {
  const requested: string[] = [];
  const pages = [
    {
      servers: [
        {
          server: {
            name: "io.example/alpha",
            description: "Alpha server",
            version: "1.0.0",
          },
          _meta: {
            "io.modelcontextprotocol.registry/official": {
              status: "active",
            },
          },
        },
      ],
      metadata: { nextCursor: "next-page" },
    },
    {
      servers: [
        {
          server: {
            name: "io.example/beta",
            description: "Beta server",
            version: "2.0.0",
          },
          _meta: {
            "io.modelcontextprotocol.registry/official": {
              status: "deleted",
            },
          },
        },
        {
          server: {
            name: "io.example/gamma",
            description: "Gamma server",
            version: "3.0.0",
          },
        },
      ],
      metadata: {},
    },
  ];

  const fetcher = (async (input: URL | RequestInfo) => {
    const url = new URL(input.toString());
    requested.push(url.toString());
    const payload = pages.shift();
    assert.ok(payload);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const result = await fetchMcpRegistry(
    fetcher,
    "https://registry.example.test",
  );

  assert.deepEqual(
    result.map((entry) => entry.server.name),
    ["io.example/alpha", "io.example/gamma"],
  );
  assert.equal(requested.length, 2);
  assert.equal(new URL(requested[0]).searchParams.get("version"), "latest");
  assert.equal(new URL(requested[0]).searchParams.get("limit"), "100");
  assert.equal(new URL(requested[1]).searchParams.get("cursor"), "next-page");
});

const TEST_REGISTRY_URL = "https://registry.example.test";

function paginatedRegistry(totalPages: number) {
  let requests = 0;
  const fetcher: typeof fetch = async (input) => {
    requests++;
    assert.ok(requests <= totalPages, "unexpected extra page request");
    const url = new URL(input.toString());
    assert.equal(
      url.searchParams.get("cursor"),
      requests === 1 ? null : `page-${requests}`,
    );
    const nextCursor =
      requests < totalPages ? `page-${requests + 1}` : undefined;
    return new Response(
      JSON.stringify({
        servers: [
          {
            server: {
              name: `io.example/server-${requests}`,
              description: "Test server",
              version: "1.0.0",
            },
          },
        ],
        metadata: { nextCursor },
      }),
    );
  };
  return { fetcher, requestCount: () => requests };
}

test("fetchMcpRegistry completes registries larger than the former 1000-page limit", async () => {
  const { fetcher, requestCount } = paginatedRegistry(1001);
  const result = await fetchMcpRegistry(fetcher, TEST_REGISTRY_URL);

  assert.equal(requestCount(), 1001);
  assert.equal(result.length, 1001);
  assert.ok(
    result.some((entry) => entry.server.name === "io.example/server-1001"),
  );
});

test("a registry ending exactly at the configured page limit succeeds", async () => {
  const { fetcher, requestCount } = paginatedRegistry(2);
  const result = await fetchMcpRegistry(fetcher, TEST_REGISTRY_URL, 2);

  assert.equal(result.length, 2);
  assert.equal(requestCount(), 2);
});

test("a continuing cursor at the configured page limit rejects without returning partial data", async () => {
  const { fetcher, requestCount } = paginatedRegistry(3);
  await assert.rejects(
    () => fetchMcpRegistry(fetcher, TEST_REGISTRY_URL, 2),
    /exceeded 2 pages/,
  );
  assert.equal(requestCount(), 2);
});

test("MCP registry page limit configuration is bounded and rejects invalid values", () => {
  assert.equal(parseMcpRegistryMaxPages(), 5000);
  assert.equal(parseMcpRegistryMaxPages("1"), 1);
  assert.equal(parseMcpRegistryMaxPages("6000"), 6000);
  assert.equal(parseMcpRegistryMaxPages("20000"), 20_000);

  for (const value of [
    "",
    "0",
    "-1",
    "1.5",
    "1e3",
    "NaN",
    "Infinity",
    " 100 ",
    "20001",
  ]) {
    assert.throws(
      () => parseMcpRegistryMaxPages(value),
      /MCP_REGISTRY_MAX_PAGES must be an integer/,
    );
  }
});

test("invalid numeric page limits fail before fetching", async () => {
  for (const maxPages of [0, -1, 1.5, NaN, Infinity, 20_001]) {
    const { fetcher, requestCount } = paginatedRegistry(1);
    await assert.rejects(
      () => fetchMcpRegistry(fetcher, TEST_REGISTRY_URL, maxPages),
      /MCP_REGISTRY_MAX_PAGES must be an integer/,
    );
    assert.equal(requestCount(), 0);
  }
});

test("fetchMcpRegistry fails closed on malformed responses", async () => {
  const fetcher = (async () =>
    new Response(JSON.stringify({ metadata: {} }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  await assert.rejects(
    () => fetchMcpRegistry(fetcher, "https://registry.example.test"),
    /servers array/,
  );
});

test("ingested URL templates require setup before generating an install link", async () => {
  for (const url of [
    "https://example.com/mcp/{tenant}",
    "https://example.com/mcp?tenant={tenant}",
    "https://{tenant}.example.com/mcp",
    "https://example.com/mcp/%7Btenant%7D",
  ]) {
    const fetcher = (async () =>
      new Response(
        JSON.stringify({
          servers: [
            {
              server: {
                name: "io.example/tenant",
                description: "Tenant endpoint",
                version: "1.0.0",
                remotes: [
                  {
                    type: "streamable-http",
                    url,
                    variables: { tenant: { isRequired: true } },
                  },
                ],
              },
            },
          ],
        }),
      )) as typeof fetch;
    const [entry] = await fetchMcpRegistry(fetcher);
    const result = evaluateLmStudioCompatibility(entry.server);
    assert.equal(result.status, "setup-required", url);
    assert.deepEqual(result.requiredInputs, ["tenant"], url);
    assert.equal(result.deeplink, undefined, url);
  }
});

test("ingested default URL values resolve before installation", async () => {
  const fetcher = (async () =>
    new Response(
      JSON.stringify({
        servers: [
          {
            server: {
              name: "io.example/tenant",
              description: "Tenant endpoint",
              version: "1.0.0",
              remotes: [
                {
                  type: "streamable-http",
                  url: "https://example.com/mcp/{tenant}",
                  variables: { tenant: { default: "demo" } },
                },
              ],
            },
          },
        ],
      }),
    )) as typeof fetch;
  const [entry] = await fetchMcpRegistry(fetcher);
  const result = evaluateLmStudioCompatibility(entry.server);
  assert.equal(result.status, "ready");
  assert.equal(result.config?.url, "https://example.com/mcp/demo");
  const config = new URL(result.deeplink!).searchParams.get("config")!;
  assert.equal(
    JSON.parse(Buffer.from(config, "base64").toString()).url,
    result.config?.url,
  );
});

test("repeated pagination cursors fail instead of looping", async () => {
  let requests = 0;
  const fetcher = (async () => {
    requests++;
    return new Response(
      JSON.stringify({ servers: [], metadata: { nextCursor: "loop" } }),
    );
  }) as typeof fetch;
  await assert.rejects(fetchMcpRegistry(fetcher), /Repeated.*cursor/);
  assert.equal(requests, 2);
});

test("empty registry and malformed entries fail closed", async () => {
  for (const servers of [[], [null], [{ server: { name: "test/broken" } }]]) {
    const fetcher = (async () =>
      new Response(JSON.stringify({ servers }))) as typeof fetch;
    await assert.rejects(fetchMcpRegistry(fetcher));
  }
});
