#!/usr/bin/env node
// MCP server for Block Farm Editor. Speaks MCP over stdio, and reads and manages
// the block definitions of an Umbraco site that has BlockFarmEditor.Umbraco installed.
//
//   node server.mjs [--env <file>]
//
// It signs in as an Umbraco API user (Users > API users in the backoffice),
// the same credentials the Umbraco CMS Developer MCP server takes:
//
//   UMBRACO_BASE_URL       https://localhost:44391
//   UMBRACO_CLIENT_ID      the API user's client id
//   UMBRACO_CLIENT_SECRET  the API user's client secret
//
// Each is read from the environment, or from the KEY=VALUE file given with
// --env. The environment wins. For a site with a self-signed certificate, set
// NODE_EXTRA_CA_CERTS to the certificate.
//
// Node 18 or later, no dependencies.

import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const SERVER_INFO = { name: 'blockfarmeditor', version: '1.0.0' };

// Newest first. The server answers with the client's version when it is listed here.
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const TOKEN_PATH = '/umbraco/management/api/v1/security/back-office/token';
const DEFINITIONS_PATH = '/umbraco/blockfarmeditor/definitions';

const TYPES = ['partial', 'viewcomponent'];

const ALIAS = {
  type: 'string',
  description: 'Alias of the block\'s element type, for example "card". Case sensitive.'
};
const TYPE = {
  type: 'string',
  enum: TYPES,
  description:
    '"partial" renders the block with the partial view at viewPath. ' +
    '"viewcomponent" renders it with the view component registered in code for the alias, with [assembly: BlockFarmEditorDefinition("<alias>", ViewComponentType = typeof(...))].'
};
const VIEW_PATH = {
  type: 'string',
  description: 'Path of the partial view, for example "~/Views/Partials/Blocks/Card.cshtml". Needed when type is "partial".'
};
const CATEGORY = {
  type: 'string',
  description: 'The group the block is listed under in the block picker, for example "Blocks" or "Containers".'
};
const ENABLED = {
  type: 'boolean',
  description: 'Whether the block is offered in the block picker and rendered. A disabled block renders nothing on pages that use it.'
};

const TOOLS = [
  {
    name: 'get-block-definitions',
    title: 'Get block definitions',
    description:
      'Lists the Block Farm Editor blocks a site offers: every enabled block definition, ordered by category and name. ' +
      'Each has the element type it belongs to (alias, name, description, icon, and contentTypeKey, which is the value a block in a page\'s block tree carries), ' +
      'its category in the block picker, and how it renders (type "partial" with a viewPath, or a viewComponent). ' +
      'A block whose definition is disabled or missing is not listed, and does not render.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Only the definitions in this category, for example "Containers". Not case sensitive.'
        },
        alias: {
          type: 'string',
          description: 'Only the definition for this element type alias, for example "card". Not case sensitive.'
        }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'create-block-definition',
    title: 'Create block definition',
    description:
      'Makes an element type a Block Farm Editor block, by creating its block definition. ' +
      'The element type must exist already, and so must the partial view or view component that renders it: this tool creates neither. ' +
      'An element type can have one definition. The API user needs access to the Settings section.',
    inputSchema: {
      type: 'object',
      properties: {
        alias: ALIAS,
        category: CATEGORY,
        type: { ...TYPE, default: 'partial' },
        viewPath: VIEW_PATH,
        enabled: { ...ENABLED, default: true }
      },
      required: ['alias', 'category'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'update-block-definition',
    title: 'Update block definition',
    description:
      'Changes the block definition of an element type: how it renders, its category, or whether it is enabled. ' +
      'Only the values given are changed. Works on a disabled definition too, which is how to enable one again. ' +
      'The API user needs access to the Settings section.',
    inputSchema: {
      type: 'object',
      properties: {
        alias: ALIAS,
        category: CATEGORY,
        type: TYPE,
        viewPath: VIEW_PATH,
        enabled: ENABLED
      },
      required: ['alias'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'delete-block-definition',
    title: 'Delete block definition',
    description:
      'Deletes the block definition of an element type, so it is no longer a block. This cannot be undone. ' +
      'The element type, its view, and the content already saved on pages are left alone, but pages that use the block stop rendering it. ' +
      'To take a block out of use and keep its definition, use update-block-definition with enabled false. ' +
      'The API user needs access to the Settings section.',
    inputSchema: {
      type: 'object',
      properties: { alias: ALIAS },
      required: ['alias'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  }
];

/** An error whose message is meant for the person using the tool. */
export class ToolError extends Error {}

/** Parses KEY=VALUE lines. Blank lines and lines starting with # are skipped; a value may be quoted. */
export function parseEnvFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

/** Reads the settings from the environment, falling back to the file named by --env. */
export function loadConfig(argv, env) {
  let file = {};
  const flag = argv.indexOf('--env');
  if (flag !== -1) {
    const path = argv[flag + 1];
    if (!path) throw new ToolError('--env needs the path of a file.');
    try {
      file = parseEnvFile(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new ToolError(`The --env file ${path} could not be read: ${error.message}`);
    }
  }

  const read = name => (env[name] || file[name] || '').trim();
  return {
    baseUrl: read('UMBRACO_BASE_URL').replace(/\/+$/, ''),
    clientId: read('UMBRACO_CLIENT_ID'),
    clientSecret: read('UMBRACO_CLIENT_SECRET')
  };
}

function describeNetworkError(error) {
  // fetch reports "fetch failed" and keeps the reason, such as a refused connection or an untrusted certificate, in cause.
  const cause = error?.cause;
  const reason = cause?.code || cause?.message || error?.message || String(error);
  return /CERT|certificate|self.signed/i.test(reason)
    ? `${reason}. For a self-signed certificate, set NODE_EXTRA_CA_CERTS to the certificate file.`
    : reason;
}

/** Calls the site as the API user. Keeps the access token until shortly before it expires. */
export function createClient(config, fetchImpl = fetch) {
  let token = null;
  let tokenExpires = 0;
  let signingIn = null;

  function requireConfig() {
    const missing = [
      ['UMBRACO_BASE_URL', config.baseUrl],
      ['UMBRACO_CLIENT_ID', config.clientId],
      ['UMBRACO_CLIENT_SECRET', config.clientSecret]
    ].filter(([, value]) => !value).map(([name]) => name);

    if (missing.length > 0) {
      throw new ToolError(
        `Not configured: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set. ` +
        'Set them in the environment of this MCP server, or in a file passed with --env. ' +
        'The client id and secret are those of an Umbraco API user.'
      );
    }
  }

  async function request(url, init) {
    try {
      return await fetchImpl(url, { ...init, redirect: 'manual' });
    } catch (error) {
      throw new ToolError(`Could not reach ${config.baseUrl}: ${describeNetworkError(error)}`);
    }
  }

  async function signIn() {
    const response = await request(config.baseUrl + TOKEN_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId,
        client_secret: config.clientSecret
      })
    });

    if (response.status === 400 || response.status === 401) {
      throw new ToolError(
        `Umbraco refused the API user's credentials (HTTP ${response.status}). ` +
        'Check UMBRACO_CLIENT_ID and UMBRACO_CLIENT_SECRET, and that UMBRACO_BASE_URL is the root of the site.'
      );
    }
    if (!response.ok) {
      throw new ToolError(`Signing in to ${config.baseUrl} failed with HTTP ${response.status}. Check that UMBRACO_BASE_URL is the root of the site.`);
    }

    const body = await response.json();
    if (!body.access_token) throw new ToolError('Umbraco answered the sign in without an access token.');

    token = body.access_token;
    // Renew a little early, so a token is not sent as it runs out.
    tokenExpires = Date.now() + Math.max(0, (Number(body.expires_in) || 300) - 30) * 1000;
  }

  /** Calls that arrive together share one sign in: Umbraco can fail when the same client asks for several tokens at once. */
  function ensureToken() {
    if (token && Date.now() < tokenExpires) return Promise.resolve();
    signingIn ??= signIn().finally(() => (signingIn = null));
    return signingIn;
  }

  /**
   * Sends one request as the API user. Returns the status and the body (parsed when it is JSON, otherwise text) of an
   * answer the caller can act on: a success, or a 400, 404 or 409. Anything else is thrown.
   */
  async function send(method, path, body) {
    requireConfig();

    for (let attempt = 0; ; attempt++) {
      await ensureToken();

      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      const response = await request(config.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });

      if (response.status === 401 && attempt === 0) {
        // The token was revoked or the site restarted: sign in again, once.
        token = null;
        continue;
      }
      if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
        throw new ToolError(
          `The API user is not allowed to ${method} ${path} (HTTP ${response.status}). ` +
          (method === 'GET' ? 'It needs access to the backoffice.' : 'It needs access to the Settings section.')
        );
      }

      const text = await response.text();
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Errors come back as plain text.
      }

      if (response.ok || [400, 404, 409].includes(response.status)) return { status: response.status, body: parsed };

      throw new ToolError(`${method} ${path} failed with HTTP ${response.status}${text ? `: ${text}` : '.'}`);
    }
  }

  return { send, baseUrl: config.baseUrl };
}

const messageOf = body => (typeof body === 'string' ? body : JSON.stringify(body));

function endpointMissing(client, path) {
  return new ToolError(
    `${client.baseUrl}${path} was not found. The site needs a version of BlockFarmEditor.Umbraco that has this endpoint, ` +
    'and UMBRACO_BASE_URL must be the root of the site.'
  );
}

function optionalString(args, name) {
  const value = args?.[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ToolError(`${name} must be a string.`);
  return value.trim();
}

function requiredString(args, name) {
  const value = optionalString(args, name);
  if (!value) throw new ToolError(`${name} is required.`);
  return value;
}

function optionalBoolean(args, name) {
  const value = args?.[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new ToolError(`${name} must be true or false.`);
  return value;
}

function optionalType(args) {
  const value = optionalString(args, 'type')?.toLowerCase();
  if (value === undefined) return undefined;
  if (!TYPES.includes(value)) throw new ToolError(`type must be one of: ${TYPES.join(', ')}.`);
  return value;
}

function requireViewPath(definition) {
  if (definition.type === 'partial' && !definition.viewPath) {
    throw new ToolError('viewPath is required when type is "partial".');
  }
}

/** The enabled definitions, or null from a site whose package does not have the list endpoint. */
async function listDefinitions(client) {
  const { status, body } = await client.send('GET', `${DEFINITIONS_PATH}/list`);
  if (status !== 200) return null;
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * A saved definition only becomes a block when the site has an element type with its alias. Nothing checks that on
 * save, so look for the block in the list afterwards and say so when it is not there.
 */
async function describeSaved(client, definition) {
  const result = { definition };
  if (!definition.enabled) {
    result.offered = false;
    result.note = 'The definition is disabled, so the block is not offered in the block picker and is not rendered.';
    return result;
  }

  const definitions = await listDefinitions(client);
  if (definitions === null) return result;

  result.offered = definitions.some(x => x.alias === definition.contentTypeAlias);
  if (!result.offered) {
    result.note =
      `The definition is saved, but the site has no element type with the alias "${definition.contentTypeAlias}", so the block is not offered. ` +
      'Aliases are case sensitive. Create the element type, or delete this definition and create it again under the right alias.';
  }
  return result;
}

async function getBlockDefinitions(client, args) {
  const category = optionalString(args, 'category')?.toLowerCase();
  const alias = optionalString(args, 'alias')?.toLowerCase();

  let definitions = await listDefinitions(client);
  if (definitions === null) throw endpointMissing(client, `${DEFINITIONS_PATH}/list`);

  if (category) definitions = definitions.filter(x => String(x.category ?? '').toLowerCase() === category);
  if (alias) definitions = definitions.filter(x => String(x.alias ?? '').toLowerCase() === alias);

  return { count: definitions.length, definitions };
}

async function createBlockDefinition(client, args) {
  const definition = {
    contentTypeAlias: requiredString(args, 'alias'),
    type: optionalType(args) ?? 'partial',
    viewPath: optionalString(args, 'viewPath') ?? '',
    category: requiredString(args, 'category'),
    enabled: optionalBoolean(args, 'enabled') ?? true
  };
  requireViewPath(definition);

  const { status, body } = await client.send('POST', `${DEFINITIONS_PATH}/create`, definition);
  if (status === 409) throw new ToolError(`${messageOf(body)}. Use update-block-definition to change it.`);
  if (status !== 201 || !body?.data) throw new ToolError(`The definition was not created (HTTP ${status}): ${messageOf(body)}`);

  return describeSaved(client, body.data);
}

async function updateBlockDefinition(client, args) {
  const alias = requiredString(args, 'alias');
  const changes = {
    type: optionalType(args),
    viewPath: optionalString(args, 'viewPath'),
    category: optionalString(args, 'category'),
    enabled: optionalBoolean(args, 'enabled')
  };
  if (Object.values(changes).every(x => x === undefined)) {
    throw new ToolError('Nothing to change: give at least one of type, viewPath, category, enabled.');
  }
  if (changes.category === '') throw new ToolError('category cannot be empty.');

  const found = await client.send('GET', `${DEFINITIONS_PATH}/index?alias=${encodeURIComponent(alias)}`);
  const current = found.status === 200 ? found.body?.data : null;
  if (!current) {
    throw new ToolError(`There is no definition for the alias "${alias}". Aliases are case sensitive. Use create-block-definition to make one.`);
  }

  // The endpoint replaces all four values, so send the current ones for what is not being changed.
  const definition = {
    type: changes.type ?? current.type,
    viewPath: changes.viewPath ?? current.viewPath ?? '',
    category: changes.category ?? current.category,
    enabled: changes.enabled ?? current.enabled
  };
  requireViewPath(definition);

  const { status, body } = await client.send('PUT', `${DEFINITIONS_PATH}/update/${current.id}`, definition);
  if (status !== 200 || !body?.data) throw new ToolError(`The definition was not updated (HTTP ${status}): ${messageOf(body)}`);

  return describeSaved(client, body.data);
}

async function deleteBlockDefinition(client, args) {
  const alias = requiredString(args, 'alias');
  const path = `${DEFINITIONS_PATH}/delete`;

  const { status, body } = await client.send('DELETE', `${path}?alias=${encodeURIComponent(alias)}`);
  // The endpoint explains a 404 of its own. A 404 with nothing in it is the site not having the endpoint.
  if (status === 404 && !body) throw endpointMissing(client, path);
  if (status === 404) throw new ToolError(`${messageOf(body)}. Aliases are case sensitive.`);
  if (status !== 200) throw new ToolError(`The definition was not deleted (HTTP ${status}): ${messageOf(body)}`);

  return { deleted: body?.data ?? null };
}

const HANDLERS = {
  'get-block-definitions': getBlockDefinitions,
  'create-block-definition': createBlockDefinition,
  'update-block-definition': updateBlockDefinition,
  'delete-block-definition': deleteBlockDefinition
};

/** Answers one JSON-RPC message. Returns the response, or null for a notification. */
export async function handleMessage(message, client) {
  const { id, method, params } = message ?? {};
  const isRequest = id !== undefined && id !== null;
  const result = value => ({ jsonrpc: '2.0', id, result: value });
  const failure = (code, text) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });

  if (typeof method !== 'string') {
    // A response to something this server never asked, or not a message at all.
    return isRequest && !('result' in message) && !('error' in message) ? failure(-32600, 'Invalid request') : null;
  }
  if (!isRequest) return null;

  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion;
      return result({
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          'Reads and manages Block Farm Editor block definitions on an Umbraco site. Use get-block-definitions to learn which blocks ' +
          'the site offers before adding blocks to a page. A block definition makes an existing element type a block: create, ' +
          'update and delete them with the other tools.'
      });
    }
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools: TOOLS });
    case 'tools/call': {
      const handler = Object.hasOwn(HANDLERS, params?.name ?? '') ? HANDLERS[params.name] : null;
      if (!handler) return failure(-32602, `Unknown tool: ${params?.name}`);
      try {
        const data = await handler(client, params.arguments);
        return result({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
      } catch (error) {
        const text = error instanceof ToolError ? error.message : `Unexpected error: ${error?.message ?? error}`;
        return result({ content: [{ type: 'text', text }], isError: true });
      }
    }
    default:
      return failure(-32601, `Method not found: ${method}`);
  }
}

function main() {
  let client;
  try {
    client = createClient(loadConfig(process.argv.slice(2), process.env));
  } catch (error) {
    // Still start, so the problem reaches the person as a tool error and not as a server that will not connect.
    const message = error.message;
    client = { baseUrl: '', send: async () => { throw new ToolError(message); } };
  }

  const send = message => process.stdout.write(JSON.stringify(message) + '\n');

  // stdout carries the protocol and nothing else: one JSON message per line.
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', async line => {
    if (!line.trim()) return;

    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }

    for (const item of Array.isArray(message) ? message : [message]) {
      const response = await handleMessage(item, client);
      if (response) send(response);
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
