import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { domainToASCII, fileURLToPath } from "node:url";

import { parse as parseDomain } from "tldts";

import {
  CATEGORY_SOURCE_CONFIG,
  SOURCE_REGISTRY,
  getCategoryConfigSha256,
} from "./category-sources.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(rootDir, "..", "common", "categories");
const buildRulesPath = path.join(rootDir, "scripts", "build-rules.mjs");
const HOSTS_LINE_PATTERN = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1)\s+(\S+)/;
const LABEL_PATTERN = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;

const extractCandidate = (line, format) => {
  const uncommented = line.split("#", 1)[0].trim();
  if (!uncommented) {
    return null;
  }
  if (format === "hosts") {
    return uncommented.match(HOSTS_LINE_PATTERN)?.[1] ?? null;
  }
  return uncommented.split(/\s+/, 1)[0];
};

const normalizeSourceDomain = (input) => {
  if (!input) {
    return null;
  }
  const unwrapped = input
    .trim()
    .toLowerCase()
    .replace(/^\*\./, "")
    .replace(/^\.+|\.+$/g, "");
  const asciiDomain = domainToASCII(unwrapped);
  if (
    !asciiDomain ||
    asciiDomain.length > 253 ||
    !asciiDomain.includes(".") ||
    net.isIP(asciiDomain) !== 0
  ) {
    return null;
  }

  const labels = asciiDomain.split(".");
  if (labels.some((label) => !LABEL_PATTERN.test(label))) {
    return null;
  }
  const parsed = parseDomain(asciiDomain, { allowPrivateDomains: true });
  if (!parsed.domain || (!parsed.isIcann && !parsed.isPrivate)) {
    return null;
  }
  return asciiDomain;
};

const isDomainOrChild = (candidate, domain) =>
  candidate === domain || candidate.endsWith(`.${domain}`);

const collapseCoveredSubdomains = (domains) => {
  const accepted = new Set();
  const byDepth = [...domains].sort((left, right) => {
    const depthDifference = left.split(".").length - right.split(".").length;
    return depthDifference || left.localeCompare(right);
  });
  for (const domain of byDepth) {
    const labels = domain.split(".");
    let covered = false;
    for (let offset = 1; offset < labels.length - 1; offset += 1) {
      if (accepted.has(labels.slice(offset).join("."))) {
        covered = true;
        break;
      }
    }
    if (!covered) {
      accepted.add(domain);
    }
  }
  return [...accepted].sort();
};

const fetchText = async (url) => {
  const response = await fetch(url, {
    headers: { "user-agent": "stay-focused-category-builder/1.0" },
  });
  if (!response.ok) {
    throw new Error(`Could not fetch ${url}: HTTP ${response.status}`);
  }
  return response.text();
};

const runRulesBuild = () =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [buildRulesPath], {
      cwd: rootDir,
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `Rule generation failed${signal ? ` with signal ${signal}` : ` with exit code ${code}`}.`,
        ),
      );
    });
  });

const buildCategory = async (categoryId, config) => {
  const sourceResults = await Promise.all(
    config.sources.map(async (sourceConfig) => {
      const text = await fetchText(sourceConfig.url);
      const domains = text
        .split(/\r?\n/)
        .map((line) => extractCandidate(line, sourceConfig.format))
        .map(normalizeSourceDomain)
        .filter(Boolean);
      return { sourceConfig, domains };
    }),
  );

  const domains = new Set(
    (config.includeDomains ?? []).map(normalizeSourceDomain).filter(Boolean),
  );
  sourceResults.forEach(({ domains: sourceDomains }) => {
    sourceDomains.forEach((domain) => domains.add(domain));
  });

  const excludedDomains = (config.excludeDomains ?? [])
    .map(normalizeSourceDomain)
    .filter(Boolean);
  const filteredDomains = [...domains].filter(
    (domain) =>
      !excludedDomains.some((excludedDomain) =>
        isDomainOrChild(domain, excludedDomain),
      ),
  );
  const normalizedDomains = collapseCoveredSubdomains(filteredDomains);
  const content = `${normalizedDomains.join("\n")}\n`;
  const sha256 = crypto.createHash("sha256").update(content).digest("hex");
  return {
    content,
    metadata: {
      configSha256: getCategoryConfigSha256(config),
      domainCount: normalizedDomains.length,
      sha256,
      sources: sourceResults.map(({ sourceConfig, domains: sourceDomains }) => ({
        filePath: sourceConfig.filePath,
        format: sourceConfig.format,
        parsedDomainCount: new Set(sourceDomains).size,
        sourceId: sourceConfig.sourceId,
        url: sourceConfig.url,
      })),
    },
  };
};

const categoryEntries = await Promise.all(
  Object.entries(CATEGORY_SOURCE_CONFIG).map(async ([categoryId, config]) => [
    categoryId,
    await buildCategory(categoryId, config),
  ]),
);
const sourceEntries = Object.values(SOURCE_REGISTRY).map((sourceInfo) => [
  sourceInfo.id,
  sourceInfo,
]);
const metadata = {
  schemaVersion: 2,
  categories: Object.fromEntries(
    categoryEntries.map(([categoryId, result]) => [categoryId, result.metadata]),
  ),
  sources: Object.fromEntries(sourceEntries),
};

const dataParentDir = path.dirname(dataDir);
await fs.mkdir(dataParentDir, { recursive: true });
const stagingDir = await fs.mkdtemp(
  path.join(dataParentDir, ".categories-stage-"),
);
try {
  await Promise.all([
    ...categoryEntries.map(([categoryId, result]) =>
      fs.writeFile(path.join(stagingDir, `${categoryId}.txt`), result.content),
    ),
    fs.writeFile(
      path.join(stagingDir, "metadata.json"),
      `${JSON.stringify(metadata, null, 2)}\n`,
    ),
  ]);

  const backupDir = path.join(
    dataParentDir,
    `.categories-backup-${process.pid}-${Date.now()}`,
  );
  let previousDataExists = true;
  try {
    await fs.rename(dataDir, backupDir);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    previousDataExists = false;
  }

  let installedData = false;
  try {
    await fs.rename(stagingDir, dataDir);
    installedData = true;
    await runRulesBuild();
  } catch (error) {
    if (installedData) {
      await fs.rm(dataDir, { force: true, recursive: true });
    }
    if (previousDataExists) {
      await fs.rename(backupDir, dataDir);
    }
    throw error;
  }
  if (previousDataExists) {
    await fs.rm(backupDir, { recursive: true });
  }
} finally {
  await fs.rm(stagingDir, { force: true, recursive: true });
}

for (const [categoryId, result] of categoryEntries) {
  process.stdout.write(`${categoryId}: ${result.metadata.domainCount} domains\n`);
}
