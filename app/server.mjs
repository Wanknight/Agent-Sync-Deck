import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { createDeploymentPlan } from "./deployment.mjs";
import {
  createContinuityPrompt,
  createDeckProfileExport,
  createRestorePlan,
  importDeckProfile,
  scanDeckProfile,
} from "./deck-profile.mjs";
import { getReadiness } from "./readiness.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function resolvePath(url) {
  const parsed = new URL(url, `http://localhost:${port}`);
  const requested = decodeURIComponent(parsed.pathname === "/" ? "/index.html" : parsed.pathname);
  const normalized = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  return join(root, normalized);
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload, null, 2));
}

function parseJsonFileContent(content) {
  return JSON.parse(String(content).replace(/^\uFEFF/, ""));
}

export async function handleApi(route, services = {}) {
  const parsedRoute =
    route instanceof URL
      ? route
      : new URL(String(route || "/"), `http://localhost:${port}`);
  const pathname = parsedRoute.pathname;
  const readReadiness = services.getReadiness || getReadiness;
  const readDeckProfile = services.scanDeckProfile || scanDeckProfile;
  const readImportedDeckProfileFile = services.readImportedDeckProfileFile || ((path) => readFileSync(path, "utf8"));
  const readImportedDeckProfile =
    services.readImportedDeckProfile ||
    (() => {
      const importPath = parsedRoute.searchParams.get("path");
      if (importPath) {
        return parseJsonFileContent(readImportedDeckProfileFile(importPath));
      }
      return createDeckProfileExport(readDeckProfile());
    });
  if (pathname === "/api/readiness") {
    return {
      statusCode: 200,
      body: await readReadiness(),
    };
  }

  if (pathname === "/api/deployment-plan") {
    const readiness = await readReadiness();
    return {
      statusCode: 200,
      body: createDeploymentPlan(readiness),
    };
  }

  if (pathname === "/api/deck-profile") {
    return {
      statusCode: 200,
      body: readDeckProfile(),
    };
  }

  if (pathname === "/api/deck-profile-export") {
    return {
      statusCode: 200,
      body: createDeckProfileExport(readDeckProfile(), { transport: "local-folder" }),
    };
  }

  if (pathname === "/api/deck-profile-import") {
    return {
      statusCode: 200,
      body: importDeckProfile(readImportedDeckProfile(), {
        importedAt: services.importNow?.(),
        destinationMachine: services.destinationMachine?.(),
      }),
    };
  }

  if (pathname === "/api/restore-plan") {
    const readiness = await readReadiness();
    const profile = readDeckProfile();
    return {
      statusCode: 200,
      body: createRestorePlan(profile, readiness),
    };
  }

  if (pathname === "/api/continuity") {
    const profile = readDeckProfile();
    return {
      statusCode: 200,
      body: {
        generatedAt: new Date().toISOString(),
        items: (profile.handoffs || []).map((handoff) => ({
          ...handoff,
          prompt: createContinuityPrompt(handoff),
        })),
      },
    };
  }

  return null;
}

export function createAgentDeckServer() {
  return createServer(async (request, response) => {
  const parsed = new URL(request.url || "/", `http://localhost:${port}`);
  if (parsed.pathname.startsWith("/api/")) {
    try {
      const apiResponse = await handleApi(parsed);
      if (!apiResponse) {
        sendJson(response, 404, {
          error: "api_not_found",
          message: `${parsed.pathname} is not a supported API route.`,
        });
        return;
      }
      sendJson(response, apiResponse.statusCode, apiResponse.body);
    } catch (error) {
      sendJson(response, 500, {
        error: "api_request_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  const filePath = resolvePath(request.url || "/");
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  response.writeHead(200, {
    "content-type": types[extname(filePath)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  createReadStream(filePath).pipe(response);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createAgentDeckServer().listen(port, () => {
    console.log(`Agent-Deck UI running at http://localhost:${port}`);
  });
}
