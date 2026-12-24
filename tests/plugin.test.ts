import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginPath = path.join(projectRoot, '.cursor-plugin', 'plugin.json');
const mcpPath = path.join(projectRoot, 'mcp.json');
const skillPath = path.join(projectRoot, 'skills', 'generic-imap-smtp-mail', 'SKILL.md');

const REQUIRED_VARIABLES = ['MAIL_EMAIL', 'MAIL_PASSWORD'];
const OPTIONAL_VARIABLES = [
  'MAIL_PROVIDER',
  'MAIL_FROM_NAME',
  'MAIL_IMAP_HOST',
  'MAIL_IMAP_PORT',
  'MAIL_IMAP_TLS',
  'MAIL_SMTP_HOST',
  'MAIL_SMTP_PORT',
  'MAIL_SMTP_TLS',
  'MAIL_ATTACHMENT_DIR',
];
const PLACEHOLDER = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

function collectPlaceholders(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
      found.add(match[1]!);
    }
    return found;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectPlaceholders(entry, found);
    }
    return found;
  }
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) {
      collectPlaceholders(entry, found);
    }
  }
  return found;
}

describe('plugin manifest', () => {
  it('is valid JSON with the documented fields', () => {
    const plugin = readJson(pluginPath);

    expect(plugin.name).toBe('generic-imap-smtp-mail');
    expect(String(plugin.name)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(typeof plugin.displayName).toBe('string');
    expect(String(plugin.displayName).length).toBeGreaterThan(3);
    expect(typeof plugin.description).toBe('string');
    expect(String(plugin.description).length).toBeGreaterThan(20);
    expect(plugin.version).toBe('0.2.0');
    expect(plugin.author).toEqual({ name: 'Heliostest' });
    expect(Array.isArray(plugin.keywords)).toBe(true);
    expect(plugin.mcpServers).toBe('./mcp.json');
    expect(plugin.skills).toBe('./skills/');
    // Manifest paths are relative to the plugin root, which is the directory holding .cursor-plugin/.
    expect(fs.existsSync(path.resolve(projectRoot, String(plugin.mcpServers)))).toBe(true);
    expect(fs.existsSync(path.resolve(projectRoot, String(plugin.skills)))).toBe(true);
  });

  it('declares the mail variables with titles and descriptions and no values', () => {
    const plugin = readJson(pluginPath);
    const variables = plugin.variables as { type?: string; properties?: Record<string, Record<string, unknown>>; required?: string[] };

    expect(variables.type).toBe('object');
    expect(variables.required).toEqual(REQUIRED_VARIABLES);

    const properties = variables.properties ?? {};
    for (const name of [...REQUIRED_VARIABLES, ...OPTIONAL_VARIABLES]) {
      const property = properties[name];
      expect(property, name).toBeDefined();
      expect(typeof property!.title, name).toBe('string');
      expect(String(property!.title).length, name).toBeGreaterThan(2);
      expect(typeof property!.description, name).toBe('string');
      expect(String(property!.description).length, name).toBeGreaterThan(10);
      expect(property!.default, name).toBeUndefined();
    }

    expect(String(properties.MAIL_PASSWORD!.description)).toMatch(/authorization code|app password/i);
    expect(Object.keys(properties).sort()).toEqual([...REQUIRED_VARIABLES, ...OPTIONAL_VARIABLES].sort());
  });

  it('ships the skill that documents the draft-and-confirm rule', () => {
    const skill = fs.readFileSync(skillPath, 'utf8');
    expect(skill).toContain('dry_run=true');
    expect(skill).toContain('confirm=true');
    expect(skill).toMatch(/from, to, cc, bcc, subject, body and attachments/);
    expect(skill).toMatch(/Never send without that explicit approval/);
  });
});

describe('mcp.json', () => {
  it('is valid JSON that starts the launcher with placeholders only', () => {
    const mcp = readJson(mcpPath);
    const servers = mcp.mcpServers as Record<string, { command: string; args: string[]; env: Record<string, string> }>;
    const server = servers['generic-mail'];
    expect(server).toBeDefined();
    if (!server) {
      throw new Error('mcp.json must define the generic-mail server');
    }
    expect(server.command).toBe('node');
    expect(server.args).toEqual(['${CURSOR_PLUGIN_ROOT}/bin/start.mjs']);
    expect(fs.existsSync(path.join(projectRoot, 'bin', 'start.mjs'))).toBe(true);

    for (const [name, value] of Object.entries(server.env)) {
      expect(value, name).toMatch(PLACEHOLDER);
      expect(value, name).toBe(`\${${name}}`);
    }
    for (const name of REQUIRED_VARIABLES) {
      expect(server.env[name], name).toBeDefined();
    }
  });

  it('references only variables that the plugin manifest declares', () => {
    const plugin = readJson(pluginPath);
    const declared = new Set(Object.keys((plugin.variables as { properties: Record<string, unknown> }).properties));
    const mcp = readJson(mcpPath);

    const referenced = collectPlaceholders(mcp);
    referenced.delete('CURSOR_PLUGIN_ROOT');

    expect([...referenced].sort()).toEqual([...declared].sort());
    for (const name of referenced) {
      expect(declared.has(name), name).toBe(true);
    }
  });

  it('contains no credential values', () => {
    const raw = fs.readFileSync(mcpPath, 'utf8');
    expect(raw).not.toMatch(/@163\.com|@qq\.com|@gmail\.com/);
    const mcp = readJson(mcpPath);
    const servers = mcp.mcpServers as Record<string, { env: Record<string, string> }>;
    const server = servers['generic-mail'];
    if (!server) {
      throw new Error('mcp.json must define the generic-mail server');
    }
    for (const value of Object.values(server.env)) {
      expect(value).toMatch(PLACEHOLDER);
    }
  });
});
