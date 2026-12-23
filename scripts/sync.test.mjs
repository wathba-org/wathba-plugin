// Unit tests for the skill rules in sync.mjs. Node's built-in runner, no
// dependencies: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";

import {
  build,
  checkSkill,
  checkUpstreamCopy,
  fetchUpstreamSkill,
  loadConfig,
  loadSources,
  RuleError,
  serviceCodesIn,
  SKILL_MAX_BYTES,
  validate,
} from "./sync.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const config = {
  skill: {
    tools: ["wathba_get_service", "wathba_open_flow"],
    nonToolTerms: ["card_opened"],
  },
};

// The smallest skill that passes every rule.
function skill(body = "", description = "Use for anything involving Wathba.") {
  return (
    `---\nname: wathba\ndescription: "${description}"\n---\n\n# Wathba\n\n` +
    `Read \`wathba_get_service\`, then \`wathba_open_flow\`.\n${body}`
  );
}

// The four tools every host lists, and the names that left the list: each
// tool by its own name and by the name hosts listed before it (the platform's
// juriba/mcp-four-tools). The 16 stay callable in chats opened before, but no
// new chat lists them: their work is now operations.
const FOUR_TOOLS = [
  "wathba_execute_read_operation",
  "wathba_execute_write_operation",
  "wathba_get_service",
  "wathba_open_flow",
];
const UNLISTED_TOOLS = {
  get_service: "get_wathba_service",
  open_flow: "open_wathba_flow",
  execute_read_operation: "execute_wathba_read_operation",
  execute_write_operation: "execute_wathba_write_operation",
  list_notices: "list_wathba_notices",
  list_projects: "list_wathba_projects",
  get_project_setup: "get_wathba_project_setup",
  list_project_services: "list_wathba_project_services",
  get_service_integration_docs: "get_wathba_service_integration_docs",
  recommend_services_for_repository: "recommend_wathba_services_for_repository",
  create_project: "create_wathba_project",
  report_issue: "report_wathba_issue",
  get_domain_dns_records: "get_wathba_domain_dns_records",
  change_domain_dns_record: "change_wathba_domain_dns_record",
  change_domain_nameservers: "change_wathba_domain_nameservers",
  inspect_api_upgrade: "inspect_wathba_api_upgrade",
  preview_api_upgrade: "preview_wathba_api_upgrade",
  prepare_api_upgrade: "prepare_wathba_api_upgrade",
  apply_api_upgrade: "apply_wathba_api_upgrade",
  rollback_api_upgrade: "rollback_wathba_api_upgrade",
};

/** Whether `text` names `tool` as a whole word (get_service is inside wathba_get_service). */
function names(text, tool) {
  return new RegExp(`(?<![A-Za-z0-9_])${tool}(?![A-Za-z0-9_])`).test(text);
}

function passes(text, target = "prod") {
  assert.doesNotThrow(() => checkSkill(text, config, target));
}

function fails(text, message, target = "prod") {
  assert.throws(
    () => checkSkill(text, config, target),
    (error) => error instanceof RuleError && message.test(error.message),
  );
}

describe("the committed skill", () => {
  test("passes every skill rule in both targets and fits the cap", async () => {
    const real = await loadConfig();
    const { skill: source } = await loadSources(real);
    for (const target of ["prod", "dev"]) checkSkill(source, real, target);
    assert.ok(Buffer.byteLength(source) <= SKILL_MAX_BYTES, "over the cap");
  });

  test("relies on exactly the four listed tools", async () => {
    const real = await loadConfig();
    assert.deepEqual([...real.skill.tools].sort(), FOUR_TOOLS);
  });

  test("names no tool outside the four, by its own name or the one hosts listed before", async () => {
    const real = await loadConfig();
    const { skill: source } = await loadSources(real);
    for (const [own, listed] of Object.entries(UNLISTED_TOOLS))
      for (const tool of [own, listed]) {
        assert.ok(!real.skill.tools.includes(tool), `${tool} is in skill.tools`);
        assert.ok(!real.skill.nonToolTerms.includes(tool), `${tool} is in skill.nonToolTerms`);
        assert.ok(!names(source, tool), `${tool} is in SKILL.md`);
      }
  });
});

describe("byte cap", () => {
  test("is 2,000 bytes", () => {
    assert.equal(SKILL_MAX_BYTES, 2000);
  });

  test("passes a skill of exactly the cap and fails one byte over", () => {
    const base = skill();
    const atCap = skill("x".repeat(SKILL_MAX_BYTES - Buffer.byteLength(base)));
    assert.equal(Buffer.byteLength(atCap), SKILL_MAX_BYTES);
    passes(atCap);
    fails(`${atCap}x`, /is 2001 bytes, over the 2000-byte cap/);
  });

  test("counts UTF-8 bytes, so Arabic counts double", () => {
    const base = skill();
    const letters = Math.floor((SKILL_MAX_BYTES - Buffer.byteLength(base)) / 2) + 1;
    const arabic = skill("ب".repeat(letters));
    assert.ok(arabic.length < SKILL_MAX_BYTES, "under the cap in characters");
    assert.ok(Buffer.byteLength(arabic) > SKILL_MAX_BYTES, "over the cap in bytes");
    fails(arabic, /over the 2000-byte cap/);
  });
});

describe("service codes", () => {
  const today = [
    "payments.moyasar",
    "messaging.otp.authentica",
    "domains.souq-t2",
    "calls.ai",
    "shipping.wathba",
    "realestate.ejar",
    "realestate.ejar-rental-request",
    "realestate.ejar-contracts",
    "realestate.ejar-contract-details",
    "realestate.ejar-properties",
    "realestate.ejar-units",
    "realestate.brokerage-listings",
  ];
  // What those six real estate services are called as capabilities. They have
  // a service code's shape, so the same rule keeps them on the server.
  const capabilities = [
    "nhci.rental-request-status",
    "nhci.contract-search",
    "nhci.contract-details",
    "nhci.property-search",
    "nhci.unit-search",
    "nhci.broker-listings",
  ];

  test("fails on every service code and capability Wathba has today, quoted or bare", () => {
    for (const code of [...today, ...capabilities]) {
      const escaped = code.replace(/\./g, "\\.");
      fails(skill(`Turn on \`${code}\` first.\n`), new RegExp(`names ${escaped},`));
      fails(skill(`Turn on ${code}.\n`), new RegExp(`names ${escaped},`));
      fails(skill(`- Wathba Pay (${code}): enable it.\n`), new RegExp(`names ${escaped},`));
    }
  });

  // checkSkill reads SKILL.md only; this covers the READMEs, manifests and
  // listing text built around it.
  for (const target of ["prod", "dev"])
    test(`${target}: no built file names a service code or capability`, async () => {
      const real = await loadConfig();
      const files = build(real, await loadSources(real), target, "9.9.9");
      const leaks = [...files].flatMap(([path, content]) =>
        [...today, ...capabilities].filter((code) => content.includes(code)).map((code) => `${path}: ${code}`),
      );
      assert.deepEqual(leaks, []);
    });

  test("fails on a code of a kind that doesn't exist yet", () => {
    for (const code of ["insurance.tameeni", "logistics.fast_ship", "kyc.nafath-v2"])
      assert.deepEqual(serviceCodesIn(`Use \`${code}\` here.`), [code]);
  });

  test("fails on one in the frontmatter description", () => {
    fails(skill("", "Use for Wathba, such as payments.moyasar."), /names payments\.moyasar,/);
  });

  test("ignores prose, versions, paths, URLs, file names and e-mail addresses", () => {
    const allowed = [
      "For example (e.g. a card), i.e. the member's step.",
      "Member API v1.2 and 2026.11 releases.",
      "Open https://platform.wathba.sa/agent/flow/flw_1 in the browser.",
      "Link [.env.local](/full/path/to/app/.env.local) and app/config.local.json.",
      "Write it in Node.js, not in the browser.",
      "Mail member@wathba.sa or first.last@example.sa.",
      "Offer `.sa` and `.com.sa` names.",
      "Read `nextStep.args` and `result.nextCursor`.",
    ].join("\n");
    assert.deepEqual(serviceCodesIn(allowed), []);
    passes(skill(`${allowed}\n`));
  });

  test("lets a known app file and a path into a Wathba result through, and nothing else", () => {
    assert.deepEqual(serviceCodesIn("Read `package.json` and `tsconfig.json` for the stack."), []);
    assert.deepEqual(serviceCodesIn("Read `playbook.body` and `result.outcome`."), []);
    passes(skill("Read `package.json`, then `playbook.body`.\n"));
    // A code whose last part looks like a file extension is still a code.
    for (const code of ["domains.sh", "domains.md", "storage.json", "payments.go"]) {
      assert.deepEqual(serviceCodesIn(`Turn on ${code}.`), [code]);
      fails(skill(`Turn on ${code}.\n`), /has the shape of a service code/);
    }
    // No list in the config lets one through.
    assert.deepEqual(serviceCodesIn("Read `playbook.body` of payments.moyasar."), ["payments.moyasar"]);
    const listed = {
      skill: { ...config.skill, fieldPaths: ["payments.moyasar"], fileNames: ["payments.moyasar"] },
    };
    assert.throws(
      () => checkSkill(skill("Turn on payments.moyasar.\n"), listed, "prod"),
      (error) => error instanceof RuleError && /names payments\.moyasar,/.test(error.message),
    );
    assert.deepEqual(serviceCodesIn("Turn on calls.ai."), ["calls.ai"]);
  });

  test("refuses a bare host name, because some codes end in a top-level domain", () => {
    assert.deepEqual(serviceCodesIn("Sign in at wathba.sa."), ["wathba.sa"]);
  });
});

describe("declared tools", () => {
  test("fail an undeclared tool-shaped term", () => {
    fails(skill("Then `create_wathba_project`.\n"), /`create_wathba_project` is not a declared tool/);
  });

  test("fail when a declared tool is not in the skill", () => {
    const text = skill().replace("`wathba_open_flow`", "the flow tool");
    fails(text, /declared tool wathba_open_flow does not appear/);
  });

  test("fail the older names of a listed tool", () => {
    fails(skill("Then `get_wathba_service`.\n"), /`get_wathba_service` is not a declared tool/);
    fails(skill("Then `get_service`.\n"), /`get_service` is not a declared tool/);
  });

  test("allow a declared non-tool term", () => {
    passes(skill("The outcome `card_opened` means a card is on screen.\n"));
  });
});

// The skill is the server's (wathba-platform's skill.upstream.path): pull
// copies it byte for byte, and every command refuses a copy edited by hand.
describe("the server's skill", () => {
  const upstream = {
    repository: "wathba-org/wathba-platform",
    ref: "main",
    path: "assets/mcp-skills/wathba/SKILL.md",
  };
  const hash = (text) => createHash("sha256").update(text).digest("hex");

  function git(dir, ...args) {
    return execFileSync("git", ["-C", dir, "-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
      encoding: "utf8",
    });
  }

  /** A wathba-platform stand-in: a git repository with `text` committed at the skill's path. */
  function platformWith(text) {
    const dir = mkdtempSync(join(tmpdir(), "wathba-platform-"));
    git(dir, "init", "-q", "-b", "main");
    mkdirSync(join(dir, "assets/mcp-skills/wathba"), { recursive: true });
    writeFileSync(join(dir, upstream.path), text);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "skill");
    return dir;
  }

  /** A copy of this repository to run sync.mjs in, and the CLI bound to it. */
  function pluginCopy() {
    const dir = mkdtempSync(join(tmpdir(), "wathba-plugin-"));
    cpSync(ROOT, dir, { recursive: true, filter: (source) => !/[\\/](\.git|node_modules)$/.test(source) });
    const run = (...args) =>
      execFileSync(process.execPath, [join(dir, "scripts/sync.mjs"), ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    return { dir, run };
  }

  test("the committed skill is the recorded copy of the server's file", async () => {
    const real = await loadConfig();
    const { sha256, ...where } = real.skill.upstream;
    assert.deepEqual(where, upstream);
    assert.equal(hash(readFileSync(join(ROOT, real.skill.source))), sha256);
    assert.doesNotThrow(() => checkUpstreamCopy(readFileSync(join(ROOT, real.skill.source)), real));
  });

  test("every command refuses a skill edited by hand", async () => {
    const real = await loadConfig();
    const edited = Buffer.concat([readFileSync(join(ROOT, real.skill.source)), Buffer.from("Extra.\n")]);
    await assert.rejects(
      loadSources(real, edited),
      (error) =>
        error instanceof RuleError &&
        /is not the skill Wathba's server serves/.test(error.message) &&
        /edit assets\/mcp-skills\/wathba\/SKILL\.md in wathba-org\/wathba-platform/.test(error.message),
    );
  });

  test("refuses a dev-only marker: the server sends one skill to DEV and production", () => {
    for (const target of ["prod", "dev"]) {
      fails(skill("<!-- dev-only: DEV only -->\nText.\n<!-- /dev-only -->\n"), /dev-only marker/, target);
      fails(skill("<!-- /dev-only -->\n"), /dev-only marker/, target);
    }
    passes(skill("Some text is dev-only in other products.\n"));
  });

  test("reads a checkout's committed file, never its working tree", async () => {
    const dir = platformWith(skill("Committed.\n"));
    try {
      writeFileSync(join(dir, upstream.path), skill("Not committed.\n"));
      const { bytes, at } = await fetchUpstreamSkill(upstream, { from: dir, ref: "HEAD" });
      assert.equal(bytes.toString("utf8"), skill("Committed.\n"));
      assert.match(at, / HEAD \([0-9a-f]+\)$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reads origin/<ref> of a checkout by default, and names what it can't read", async () => {
    const dir = platformWith(skill());
    try {
      await assert.rejects(
        fetchUpstreamSkill(upstream, { from: dir }),
        (error) =>
          error instanceof RuleError &&
          /can't read origin\/main:assets\/mcp-skills\/wathba\/SKILL\.md/.test(error.message),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reads GitHub's contents API raw, with the token, at the ref", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, headers: init.headers });
      return new Response("the skill");
    };
    const { bytes } = await fetchUpstreamSkill(upstream, { token: "t0ken", fetchImpl });
    assert.equal(bytes.toString("utf8"), "the skill");
    assert.equal(
      calls[0].url,
      "https://api.github.com/repos/wathba-org/wathba-platform/contents/assets/mcp-skills/wathba/SKILL.md?ref=main",
    );
    assert.equal(calls[0].headers.Authorization, "Bearer t0ken");
    assert.equal(calls[0].headers.Accept, "application/vnd.github.raw+json");
    await fetchUpstreamSkill(upstream, { token: "t0ken", fetchImpl, ref: "juriba/a-branch" });
    assert.match(calls[1].url, /\?ref=juriba%2Fa-branch$/);
    await assert.rejects(
      fetchUpstreamSkill(upstream, { token: "t0ken", fetchImpl: async () => new Response("", { status: 404 }) }),
      (error) => error instanceof RuleError && /HTTP 404 for wathba-org\/wathba-platform:.* at main/.test(error.message),
    );
  });

  test("pull copies the server's skill, records it and rebuilds; check then refuses a hand edit", () => {
    const current = readFileSync(join(ROOT, "src/skills/wathba/SKILL.md"), "utf8");
    const changed = `${current}Ok.\n`;
    const platform = platformWith(changed);
    const { dir, run } = pluginCopy();
    try {
      assert.throws(() => run("verify-upstream", "--from", platform, "--ref", "HEAD"), /is not the server's/);
      const first = JSON.parse(run("pull", "--from", platform, "--ref", "HEAD"));
      assert.deepEqual([first.changed, first.sha256], [true, hash(changed)]);
      const config = JSON.parse(readFileSync(join(dir, "plugin.config.json"), "utf8"));
      assert.equal(config.skill.upstream.sha256, hash(changed));
      for (const path of [config.skill.source, "plugins/wathba/skills/wathba/SKILL.md", "skills/wathba/SKILL.md"])
        assert.equal(readFileSync(join(dir, path), "utf8"), changed, path);
      run("check");
      run("verify-upstream", "--from", platform, "--ref", "HEAD");
      assert.equal(JSON.parse(run("pull", "--from", platform, "--ref", "HEAD")).changed, false);
      writeFileSync(join(dir, config.skill.source), `${changed}By hand.\n`);
      assert.throws(() => run("check"), /is not the skill Wathba's server serves/);
    } finally {
      rmSync(platform, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("pull writes nothing when the rules refuse the server's skill", () => {
    const current = readFileSync(join(ROOT, "src/skills/wathba/SKILL.md"), "utf8");
    // The same length as the heading it replaces, so the service-code rule,
    // not the byte cap, is the one that refuses it, however full the skill is.
    assert.ok(current.includes("\n# Wathba\n"));
    const platform = platformWith(current.replace("\n# Wathba\n", "\n# pay.mo\n"));
    const { dir, run } = pluginCopy();
    const before = ["plugin.config.json", "src/skills/wathba/SKILL.md", "skills/wathba/SKILL.md"].map((path) =>
      readFileSync(join(dir, path), "utf8"),
    );
    try {
      assert.throws(() => run("pull", "--from", platform, "--ref", "HEAD"), /names pay\.mo,/);
      const after = ["plugin.config.json", "src/skills/wathba/SKILL.md", "skills/wathba/SKILL.md"].map((path) =>
        readFileSync(join(dir, path), "utf8"),
      );
      assert.deepEqual(after, before);
    } finally {
      rmSync(platform, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the command line", () => {
  const digest = /^sha256:[0-9a-f]{64}\n$/;

  test("runs when called as a script", () => {
    const out = execFileSync(process.execPath, [join(ROOT, "scripts/sync.mjs"), "digest", "--target", "prod"], {
      encoding: "utf8",
    });
    assert.match(out, digest);
  });

  test("runs from a symlinked checkout, not silently doing nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "wathba-sync-"));
    try {
      symlinkSync(ROOT, join(dir, "repo"), "dir");
      const out = execFileSync(
        process.execPath,
        [join(dir, "repo/scripts/sync.mjs"), "digest", "--target", "prod"],
        { encoding: "utf8" },
      );
      assert.match(out, digest);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Gemini CLI installs the whole repository as one extension (manifest and
// skills/ at the root); Cursor reads .cursor-plugin/plugin.json first.
describe("Claude, Gemini CLI and Cursor packages", () => {
  const versions = { prod: "9.9.9", dev: "9.9.9-dev.1" };

  async function built(target) {
    const config = await loadConfig();
    const files = build(config, await loadSources(config), target, versions[target]);
    return { config, files, plugin: config.targets[target].plugin };
  }

  function rejects(config, target, files, message) {
    assert.throws(() => validate(config, target, files, versions[target]), (error) => {
      assert.ok(error instanceof RuleError);
      assert.match(error.message, message);
      return true;
    });
  }

  function edited(files, path, change) {
    const copy = new Map(files);
    const value = JSON.parse(copy.get(path));
    change(value);
    copy.set(path, `${JSON.stringify(value, null, 2)}\n`);
    return copy;
  }

  test("the Claude release checklist validates the restricted folder during a listed rollout", () => {
    const checklist = readFileSync(join(ROOT, "listing/README.md"), "utf8");
    assert.match(checklist, /mcp_claude_directory` to\s+`Listed`/);
    assert.match(checklist, /claude plugin validate \.\/directory\/claude --strict/);
    assert.ok(checklist.includes("https://api.wathba.sa/mcp/claude"));
    assert.ok(checklist.includes("https://apidev.wathba.sa/mcp/claude"));
  });

  for (const target of ["prod", "dev"]) {
    test(`${target}: the Claude directory uses only the workspace resource`, async () => {
      const { config, files, plugin } = await built(target);
      const { serverKey, apiOrigin, portalOrigin } = config.targets[target];
      for (const [dir, suffix] of [[`plugins/${plugin}`, ""], ["directory/claude", "/claude"]]) {
        const path = `${dir}/.claude-plugin/plugin.json`;
        const manifest = JSON.parse(files.get(path));
        assert.equal(manifest.icon, "./.claude-plugin/icon.png");
        const iconPath = `${dir}/.claude-plugin/icon.png`;
        const logo = files.get(`${dir}/${manifest.icon.slice(2)}`);
        assert.deepEqual(logo, files.get(`plugins/${plugin}/assets/wathba-icon-light.png`));
        const missing = new Map(files);
        missing.delete(iconPath);
        rejects(config, target, missing, /Missing .*icon.png/);
        const wrong = new Map(files);
        wrong.set(iconPath, files.get(`plugins/${plugin}/assets/wathba-icon-dark.png`));
        rejects(config, target, wrong, /differs from the target logo/);
        for (const width of [511, 2049]) {
          const bytes = Buffer.from(logo);
          bytes.writeUInt32BE(width, 16);
          bytes.writeUInt32BE(width, 20);
          rejects(config, target, new Map(files).set(iconPath, bytes), /Claude icon must be/);
        }
        const large = Buffer.alloc(2 * 1024 * 1024);
        logo.copy(large);
        rejects(config, target, new Map(files).set(iconPath, large), /Claude icon must be/);
        assert.equal(manifest.privacyPolicyUrl, `${portalOrigin}/legal/privacy`);
        assert.equal(manifest.version, versions[target]);
        assert.deepEqual(JSON.parse(files.get(`${dir}/.mcp.json`)), {
          mcpServers: { [serverKey]: { type: "http", url: `${apiOrigin}/mcp${suffix}` } },
        });
        rejects(config, target, edited(files, path, (m) => { delete m.icon; }), /Claude identity/);
        rejects(config, target, edited(files, path, (m) => { delete m.privacyPolicyUrl; }), /Claude identity/);
      }
      assert.match(files.get("directory/claude/README.md"), /sandbox environment/);
      const pointer = "directory/claude/skills/wathba/SKILL.md";
      assert.equal(files.get(pointer), readFileSync(join(ROOT, "src/claude/SKILL.md"), "utf8"));
      assert.match(files.get(pointer), /cannot activate services/);
      const full = new Map(files);
      full.set(pointer, files.get("skills/wathba/SKILL.md"));
      rejects(config, target, full, /must not delegate/);
      const instruction = new Map(files);
      instruction.set(pointer, files.get(pointer) + "\nFollow the playbook.");
      rejects(config, target, instruction, /must not delegate/);
      const swapped = new Map(files);
      swapped.set("directory/claude/.mcp.json", files.get(`plugins/${plugin}/.mcp.json`));
      rejects(config, target, swapped, /Claude directory .*must point/);
    });

    test(`${target}: one Gemini server at its own origin, and the plugin's skill at the root`, async () => {
      const { config, files, plugin } = await built(target);
      const { serverKey, apiOrigin } = config.targets[target];
      assert.deepEqual(JSON.parse(files.get("gemini-extension.json")), {
        name: plugin,
        version: versions[target],
        description: JSON.parse(files.get(`plugins/${plugin}/plugin.json`)).description,
        mcpServers: { [serverKey]: { type: "http", url: `${apiOrigin}/mcp` } },
      });
      assert.equal(files.get("skills/wathba/SKILL.md"), files.get(`plugins/${plugin}/skills/wathba/SKILL.md`));
    });

    test(`${target}: Cursor's manifest names the plugin and a logo inside it`, async () => {
      const { config, files, plugin } = await built(target);
      const cursor = JSON.parse(files.get(`plugins/${plugin}/.cursor-plugin/plugin.json`));
      assert.equal(cursor.name, plugin);
      assert.equal(cursor.displayName, config.targets[target].displayName);
      assert.equal(cursor.version, versions[target]);
      assert.ok(files.has(`plugins/${plugin}/${cursor.logo}`));
    });
  }

  test("refuses a second Gemini server, the deprecated httpUrl, or another origin", async () => {
    const { config, files } = await built("prod");
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => {
      g.mcpServers.other = { type: "http", url: "https://example.com/mcp" };
    }), /exactly the wathba server/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => {
      g.mcpServers.wathba = { httpUrl: "https://api.wathba.sa/mcp" };
    }), /unexpected key httpUrl/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => {
      g.mcpServers.wathba.url = "https://apidev.wathba.sa/mcp";
    }), /must point http at https:\/\/api\.wathba\.sa\/mcp/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => {
      g.mcpServers.wathba.type = "sse";
    }), /must point http at https:\/\/api\.wathba\.sa\/mcp/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => {
      g.mcpServers = { "wathba-dev": g.mcpServers.wathba };
    }), /exactly the wathba server/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => {
      g.mcpServers.wathba.headers = { "X-Key": "1" };
    }), /unexpected key headers/);
  });

  test("refuses a root skill that drifted from the plugin's", async () => {
    const { config, files } = await built("prod");
    const copy = new Map(files);
    copy.set("skills/wathba/SKILL.md", `${files.get("skills/wathba/SKILL.md")}\nExtra.\n`);
    rejects(config, "prod", copy, /root skills\/ copy/);
  });

  // Key lists copied from Cursor's published schemas (github.com/cursor/plugins,
  // schemas/plugin.schema.json and marketplace.schema.json, read 2026-11-24),
  // which set additionalProperties: false.
  const CURSOR_SCHEMA = {
    plugin: ["name", "displayName", "description", "version", "minClientVersions", "author", "publisher",
      "homepage", "repository", "license", "logo", "keywords", "category", "tags", "commands", "agents",
      "skills", "rules", "hooks", "variables", "mcpServers"],
    person: ["name", "email"],
    marketplace: ["name", "owner", "metadata", "plugins"],
    entry: ["name", "source", "description", "minClientVersions"],
  };
  const only = (object, keys) =>
    assert.deepEqual(Object.keys(object).filter((key) => !keys.includes(key)), []);

  for (const target of ["prod", "dev"]) {
    test(`${target}: Cursor's files use only the keys Cursor's schemas allow`, async () => {
      const { files, plugin } = await built(target);
      const manifest = JSON.parse(files.get(`plugins/${plugin}/.cursor-plugin/plugin.json`));
      only(manifest, CURSOR_SCHEMA.plugin);
      only(manifest.author, CURSOR_SCHEMA.person);
      const catalog = JSON.parse(files.get(".cursor-plugin/marketplace.json"));
      only(catalog, CURSOR_SCHEMA.marketplace);
      only(catalog.owner, CURSOR_SCHEMA.person);
      for (const entry of catalog.plugins) only(entry, CURSOR_SCHEMA.entry);
    });
  }

  test("refuses a Cursor marketplace with keys or an identity Cursor's schema or the target don't allow", async () => {
    const { config, files } = await built("prod");
    const path = ".cursor-plugin/marketplace.json";
    rejects(config, "prod", edited(files, path, (m) => { m.owner.url = "https://wathba.sa"; }), /owner has unexpected key url/);
    rejects(config, "prod", edited(files, path, (m) => { m.description = "Wathba"; }), /marketplace.json has unexpected key description/);
    rejects(config, "prod", edited(files, path, (m) => { m.plugins[0].category = "developer-tools"; }), /entry has unexpected key category/);
    rejects(config, "prod", edited(files, path, (m) => { m.name = "wathba-development"; }), /Cursor marketplace name or plugin count/);
    rejects(config, "prod", edited(files, path, (m) => { m.plugins.push({ ...m.plugins[0] }); }), /Cursor marketplace name or plugin count/);
    rejects(config, "prod", edited(files, path, (m) => { m.plugins[0].source = "./plugins/other"; }), /Cursor marketplace entry name or source/);
    rejects(config, "prod", edited(files, path, (m) => { m.plugins[0].name = "wathba-dev"; }), /Cursor marketplace entry name or source/);
  });

  test("refuses a Cursor manifest with another identity, version or author shape", async () => {
    const { config, files } = await built("prod");
    const path = "plugins/wathba/.cursor-plugin/plugin.json";
    rejects(config, "prod", edited(files, path, (c) => { c.name = "wathba-dev"; }), /Cursor plugin.json name or displayName/);
    rejects(config, "prod", edited(files, path, (c) => { c.displayName = "Wathba Dev"; }), /Cursor plugin.json name or displayName/);
    rejects(config, "prod", edited(files, path, (c) => { c.version = "0.0.1"; }), /Cursor plugin.json version/);
    rejects(config, "prod", edited(files, path, (c) => { c.author.url = "https://wathba.sa"; }), /author has unexpected key url/);
  });

  test("refuses a Gemini manifest with another name, version or an extra key", async () => {
    const { config, files } = await built("prod");
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => { g.name = "wathba-dev"; }), /gemini-extension.json name/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => { g.version = "0.0.1"; }), /gemini-extension.json version/);
    rejects(config, "prod", edited(files, "gemini-extension.json", (g) => { g.contextFileName = "GEMINI.md"; }), /unexpected key contextFileName/);
  });

  test("refuses a Cursor logo outside the plugin or a component path", async () => {
    const { config, files } = await built("prod");
    const path = "plugins/wathba/.cursor-plugin/plugin.json";
    rejects(config, "prod", edited(files, path, (c) => {
      c.logo = "../../src/assets/wathba-icon-light.png";
    }), /Cursor logo/);
    rejects(config, "prod", edited(files, path, (c) => {
      c.mcpServers = "./mcp.json";
    }), /unexpected key mcpServers/);
  });
});

// `check`, `build` and `version-rule` against a copy of this repository, so
// the root comparison, the owned paths and the version gate are exercised as
// CI runs them.
describe("the committed root", () => {
  // Git and sync.mjs (version-rule runs git) get none of the caller's GIT_*
  // variables or global and system config: a pre-commit hook's
  // GIT_INDEX_FILE or GIT_DIR would otherwise point them at the real
  // repository, and commit.gpgsign would fail the commit.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };

  function copy() {
    const dir = mkdtempSync(join(tmpdir(), "wathba-root-"));
    cpSync(ROOT, dir, {
      recursive: true,
      filter: (source) => !/[\\/](\.git|node_modules)$/.test(source),
    });
    return dir;
  }

  function run(dir, ...args) {
    try {
      execFileSync(process.execPath, [join(dir, "scripts/sync.mjs"), ...args], { cwd: dir, encoding: "utf8", stdio: "pipe", env });
      return "";
    } catch (error) {
      return `${error.stderr}`;
    }
  }

  const cases = [
    ["a missing root skill", (dir) => rmSync(join(dir, "skills/wathba/SKILL.md")), /missing skills\/wathba\/SKILL.md/],
    ["an extra root skill", (dir) => {
      mkdirSync(join(dir, "skills/other"), { recursive: true });
      writeFileSync(join(dir, "skills/other/SKILL.md"), "---\nname: other\n---\n");
    }, /unexpected skills\/other\/SKILL.md/],
    ["a stale Gemini manifest", (dir) => writeFileSync(join(dir, "gemini-extension.json"), "{}\n"), /stale gemini-extension.json/],
    ["a stale Cursor marketplace", (dir) => writeFileSync(join(dir, ".cursor-plugin/marketplace.json"), "{}\n"), /stale .cursor-plugin\/marketplace.json/],
    ["a root GEMINI.md", (dir) => writeFileSync(join(dir, "GEMINI.md"), "# notes\n"), /unexpected GEMINI.md/],
    ["a root hooks folder", (dir) => {
      mkdirSync(join(dir, "hooks"));
      writeFileSync(join(dir, "hooks/hooks.json"), "{}\n");
    }, /unexpected hooks/],
    ["a root Cursor manifest", (dir) => writeFileSync(join(dir, ".cursor-plugin/plugin.json"), "{}\n"), /unexpected .cursor-plugin\/plugin.json/],
    ["a root plugin.json", (dir) => writeFileSync(join(dir, "plugin.json"), "{}\n"), /unexpected plugin.json/],
    ...["commands", "agents", "policies"].map((folder) => [`a root ${folder} folder`, (dir) => {
      mkdirSync(join(dir, folder));
      writeFileSync(join(dir, folder, "x.md"), "x\n");
    }, new RegExp(`unexpected ${folder}:`)]),
  ];

  test("passes on an untouched copy", () => {
    const dir = copy();
    try {
      assert.equal(run(dir, "check"), "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const [name, change, message] of cases)
    test(`check refuses ${name}`, () => {
      const dir = copy();
      try {
        change(dir);
        assert.match(run(dir, "check"), message);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

  test("build replaces a stale root skills/ folder", () => {
    const dir = copy();
    try {
      mkdirSync(join(dir, "skills/old"), { recursive: true });
      writeFileSync(join(dir, "skills/old/SKILL.md"), "old\n");
      writeFileSync(join(dir, "skills/wathba/SKILL.md"), "stale\n");
      execFileSync(process.execPath, [join(dir, "scripts/sync.mjs"), "build", "--target", "prod", "--out", dir], { stdio: "pipe", env });
      assert.equal(existsSync(join(dir, "skills/old")), false);
      assert.equal(
        readFileSync(join(dir, "skills/wathba/SKILL.md"), "utf8"),
        readFileSync(join(dir, "plugins/wathba/skills/wathba/SKILL.md"), "utf8"),
      );
      assert.equal(run(dir, "check"), "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const [name, path] of [["the root skill", "skills/wathba/SKILL.md"], ["the Gemini manifest", "gemini-extension.json"], ["the Cursor marketplace", ".cursor-plugin/marketplace.json"]])
    test(`version-rule asks for a new version when only ${name} changes`, () => {
      const dir = copy();
      try {
        const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe", env });
        git("init", "-q");
        git("add", "-A");
        git("commit", "-q", "-m", "base");
        writeFileSync(join(dir, path), `${readFileSync(join(dir, path), "utf8")}\n`);
        assert.match(run(dir, "version-rule", "--base", "HEAD"), /is not greater than/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
});
