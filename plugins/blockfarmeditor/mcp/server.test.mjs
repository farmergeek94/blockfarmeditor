// Run with: node --test plugins/blockfarmeditor/mcp/server.test.mjs
//
// The server is pointed at a local HTTP server that stands in for the Umbraco site.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { createClient, handleMessage, loadConfig, parseEnvFile } from './server.mjs';

// What the list endpoint returns: the enabled definitions whose element type exists.
const LISTED = [
  { key: 'k1', alias: 'bootstrapRow', name: 'Bootstrap Row', category: 'Containers', contentTypeKey: 'c1', type: 'partial', viewPath: '~/Views/Row.cshtml', viewComponent: null },
  { key: 'k2', alias: 'card', name: 'Card', category: 'Blocks', contentTypeKey: 'c2', type: 'partial', viewPath: '~/Views/Card.cshtml', viewComponent: null }
];

const ELEMENT_TYPES = ['bootstrapRow', 'card', 'hero'];

let site;
let baseUrl;
let state;

before(async () => {
  site = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      const json = (status, value) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      const text = (status, value) => {
        response.writeHead(status, { 'Content-Type': 'text/plain' });
        response.end(value);
      };
      const url = new URL(request.url, 'http://site');
      const route = `${request.method} ${url.pathname}`;

      if (route === 'POST /umbraco/management/api/v1/security/back-office/token') {
        state.signIns.push(Object.fromEntries(new URLSearchParams(body)));
        if (state.rejectCredentials) return json(400, { error: 'invalid_client' });
        return json(200, { access_token: `token-${state.signIns.length}`, expires_in: state.expiresIn });
      }

      if (!url.pathname.startsWith('/umbraco/blockfarmeditor/definitions/')) return json(404, {});

      state.calls.push({ route: `${route}${url.search}`, authorization: request.headers.authorization, body: body ? JSON.parse(body) : undefined });
      if (state.validTokens && !state.validTokens.includes(request.headers.authorization)) return json(401, {});
      if (state.forbidWrites && request.method !== 'GET') return json(403, {});

      const action = url.pathname.split('/')[4];
      const alias = url.searchParams.get('alias');
      const stored = state.definitions.find(x => x.contentTypeAlias === alias);

      if (route.startsWith('GET') && action === 'list') {
        if (state.listStatus === 302) {
          response.writeHead(302, { Location: '/umbraco/login' });
          return response.end();
        }
        if (state.listStatus !== 200) return text(state.listStatus, '');
        return json(200, {
          data: state.definitions
            .filter(x => x.enabled && ELEMENT_TYPES.includes(x.contentTypeAlias))
            .map(x => LISTED.find(listed => listed.alias === x.contentTypeAlias) ?? { alias: x.contentTypeAlias, category: x.category })
        });
      }

      if (route.startsWith('GET') && action === 'index') return json(200, stored ? { data: stored } : {});

      if (route.startsWith('POST') && action === 'create') {
        const request = JSON.parse(body);
        if (state.definitions.some(x => x.contentTypeAlias === request.contentTypeAlias)) {
          return text(409, `Definition with ContentTypeAlias '${request.contentTypeAlias}' already exists`);
        }
        const created = { id: state.definitions.length + 1, key: 'new', ...request };
        state.definitions.push(created);
        return json(201, { data: created });
      }

      if (route.startsWith('PUT') && action === 'update') {
        const id = Number(url.pathname.split('/')[5]);
        const existing = state.definitions.find(x => x.id === id);
        if (!existing) return text(404, `Definition with ID ${id} not found`);
        Object.assign(existing, JSON.parse(body));
        return json(200, { data: existing });
      }

      if (route.startsWith('DELETE') && action === 'delete' && state.hasDelete) {
        if (!stored) return text(404, `Definition with ContentTypeAlias '${alias}' not found`);
        state.definitions = state.definitions.filter(x => x !== stored);
        return json(200, { data: stored });
      }

      text(404, '');
    });
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${site.address().port}`;
});

after(() => site.close());

beforeEach(() => {
  state = {
    signIns: [],
    calls: [],
    rejectCredentials: false,
    expiresIn: 300,
    listStatus: 200,
    validTokens: null,
    forbidWrites: false,
    hasDelete: true,
    definitions: [
      { id: 1, key: 'k1', contentTypeAlias: 'bootstrapRow', type: 'partial', viewPath: '~/Views/Row.cshtml', category: 'Containers', enabled: true },
      { id: 2, key: 'k2', contentTypeAlias: 'card', type: 'partial', viewPath: '~/Views/Card.cshtml', category: 'Blocks', enabled: true }
    ]
  };
});

const routes = () => state.calls.map(x => x.route);

const client = (overrides = {}) => createClient({ baseUrl, clientId: 'id', clientSecret: 'secret', ...overrides });

async function callTool(name, mcpClient, args = {}) {
  const response = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, mcpClient);
  const { content, isError } = response.result;
  return { text: content[0].text, isError: isError === true };
}

const call = (mcpClient, args) => callTool('get-block-definitions', mcpClient, args);

async function succeed(name, args) {
  const { text, isError } = await callTool(name, client(), args);
  assert.equal(isError, false, text);
  return JSON.parse(text);
}

async function fail(name, args, mcpClient = client()) {
  const { text, isError } = await callTool(name, mcpClient, args);
  assert.equal(isError, true, text);
  return text;
}

test('initialize answers with the version the client asked for', async () => {
  const response = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, client());

  assert.equal(response.result.protocolVersion, '2025-03-26');
  assert.deepEqual(response.result.capabilities, { tools: {} });
});

test('initialize offers its newest version to a client that asks for an unknown one', async () => {
  const response = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, client());

  assert.equal(response.result.protocolVersion, '2025-11-25');
});

test('tools/list offers the four tools', async () => {
  const response = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, client());

  assert.deepEqual(response.result.tools.map(x => x.name), ['get-block-definitions', 'create-block-definition', 'update-block-definition', 'delete-block-definition']);
});

test('a notification gets no answer, and an unknown method gets an error', async () => {
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, client()), null);

  const response = await handleMessage({ jsonrpc: '2.0', id: 7, method: 'resources/list' }, client());
  assert.equal(response.error.code, -32601);
  assert.equal(response.id, 7);
});

test('get-block-definitions signs in as the API user and returns the definitions', async () => {
  const { text, isError } = await call(client());

  assert.equal(isError, false);
  assert.deepEqual(JSON.parse(text), { count: 2, definitions: LISTED });
  assert.deepEqual(state.signIns, [{ grant_type: 'client_credentials', client_id: 'id', client_secret: 'secret' }]);
  assert.deepEqual(state.calls.map(x => x.authorization), ['Bearer token-1']);
});

test('get-block-definitions filters by category and by alias, ignoring case', async () => {
  const mcpClient = client();

  assert.deepEqual(JSON.parse((await call(mcpClient, { category: 'containers' })).text).definitions.map(x => x.alias), ['bootstrapRow']);
  assert.deepEqual(JSON.parse((await call(mcpClient, { alias: 'CARD' })).text).definitions.map(x => x.alias), ['card']);
  assert.equal(JSON.parse((await call(mcpClient, { alias: 'missing' })).text).count, 0);
});

test('the access token is reused until it is about to expire', async () => {
  const mcpClient = client();
  await call(mcpClient);
  await call(mcpClient);
  assert.equal(state.signIns.length, 1);

  // A token with under 30 seconds left counts as expired already.
  state.expiresIn = 10;
  const shortLived = client();
  await call(shortLived);
  await call(shortLived);
  assert.equal(state.signIns.length, 3);
});

test('calls that arrive together share one sign in', async () => {
  const mcpClient = client();

  const results = await Promise.all([call(mcpClient), call(mcpClient), call(mcpClient)]);

  assert.deepEqual(results.map(x => x.isError), [false, false, false]);
  assert.equal(state.signIns.length, 1);
});

test('a rejected token is replaced once, and the call is retried', async () => {
  state.validTokens = ['Bearer token-2'];

  const { text, isError } = await call(client());

  assert.equal(isError, false);
  assert.equal(JSON.parse(text).count, 2);
  assert.deepEqual(state.calls.map(x => x.authorization), ['Bearer token-1', 'Bearer token-2']);
});

test('a token that keeps being rejected is reported, not retried forever', async () => {
  state.validTokens = [];

  const { text, isError } = await call(client());

  assert.equal(isError, true);
  assert.match(text, /not allowed/);
  assert.equal(state.calls.length, 2);
});

test('a redirect to the login page is reported as no access', async () => {
  state.listStatus = 302;

  const { text, isError } = await call(client());

  assert.equal(isError, true);
  assert.match(text, /not allowed.*HTTP 302/);
});

test('a site without the endpoint is reported as needing a newer package', async () => {
  state.listStatus = 404;

  const { text, isError } = await call(client());

  assert.equal(isError, true);
  assert.match(text, /was not found.*BlockFarmEditor\.Umbraco/);
});

test('wrong credentials are reported', async () => {
  state.rejectCredentials = true;

  const { text, isError } = await call(client());

  assert.equal(isError, true);
  assert.match(text, /refused the API user's credentials \(HTTP 400\)/);
  assert.equal(state.calls.length, 0);
});

test('missing settings are named, and the site is not called', async () => {
  const { text, isError } = await call(client({ clientSecret: '' }));

  assert.equal(isError, true);
  assert.match(text, /Not configured: UMBRACO_CLIENT_SECRET is not set/);
  assert.equal(state.signIns.length, 0);
});

test('a site that cannot be reached is reported', async () => {
  const { text, isError } = await call(client({ baseUrl: 'http://127.0.0.1:1' }));

  assert.equal(isError, true);
  assert.match(text, /Could not reach http:\/\/127\.0\.0\.1:1/);
});

test('an unknown tool is a protocol error', async () => {
  const response = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nope' } }, client());

  assert.equal(response.error.code, -32602);
});

test('create-block-definition posts the definition, defaulting to an enabled partial', async () => {
  const result = await succeed('create-block-definition', { alias: 'hero', category: 'Blocks', viewPath: '~/Views/Hero.cshtml' });

  const sent = { contentTypeAlias: 'hero', type: 'partial', viewPath: '~/Views/Hero.cshtml', category: 'Blocks', enabled: true };
  assert.deepEqual(state.calls[0], { route: 'POST /umbraco/blockfarmeditor/definitions/create', authorization: 'Bearer token-1', body: sent });
  assert.deepEqual(result.definition, { id: 3, key: 'new', ...sent });
  assert.equal(result.offered, true);
  assert.equal(result.note, undefined);
});

test('create-block-definition needs no view path for a view component', async () => {
  const result = await succeed('create-block-definition', { alias: 'hero', category: 'Blocks', type: 'viewcomponent' });

  assert.equal(result.definition.type, 'viewcomponent');
  assert.equal(result.definition.viewPath, '');
});

test('create-block-definition says so when no element type has the alias', async () => {
  const result = await succeed('create-block-definition', { alias: 'Hero', category: 'Blocks', viewPath: '~/Views/Hero.cshtml' });

  assert.equal(result.offered, false);
  assert.match(result.note, /no element type with the alias "Hero"/);
});

test('create-block-definition does not look for a disabled block in the list', async () => {
  const result = await succeed('create-block-definition', { alias: 'hero', category: 'Blocks', viewPath: '~/Views/Hero.cshtml', enabled: false });

  assert.equal(result.offered, false);
  assert.match(result.note, /disabled/);
  assert.deepEqual(routes(), ['POST /umbraco/blockfarmeditor/definitions/create']);
});

test('create-block-definition reports an alias that already has a definition', async () => {
  const text = await fail('create-block-definition', { alias: 'card', category: 'Blocks', viewPath: '~/Views/Card.cshtml' });

  assert.match(text, /'card' already exists\. Use update-block-definition/);
});

test('create-block-definition checks its arguments before calling the site', async () => {
  assert.match(await fail('create-block-definition', { category: 'Blocks', viewPath: '~/x.cshtml' }), /alias is required/);
  assert.match(await fail('create-block-definition', { alias: 'hero', viewPath: '~/x.cshtml' }), /category is required/);
  assert.match(await fail('create-block-definition', { alias: 'hero', category: 'Blocks' }), /viewPath is required when type is "partial"/);
  assert.match(await fail('create-block-definition', { alias: 'hero', category: 'Blocks', type: 'razor' }), /type must be one of: partial, viewcomponent/);
  assert.match(await fail('create-block-definition', { alias: 'hero', category: 'Blocks', viewPath: '~/x.cshtml', enabled: 'yes' }), /enabled must be true or false/);

  assert.equal(state.signIns.length, 0);
});

test('a write the API user may not make is reported as needing the Settings section', async () => {
  state.forbidWrites = true;

  const text = await fail('create-block-definition', { alias: 'hero', category: 'Blocks', viewPath: '~/Views/Hero.cshtml' });

  assert.match(text, /not allowed to POST .*HTTP 403.*Settings section/);
});

test('update-block-definition changes only what is given', async () => {
  const result = await succeed('update-block-definition', { alias: 'card', category: 'Content' });

  assert.deepEqual(routes(), [
    'GET /umbraco/blockfarmeditor/definitions/index?alias=card',
    'PUT /umbraco/blockfarmeditor/definitions/update/2',
    'GET /umbraco/blockfarmeditor/definitions/list'
  ]);
  assert.deepEqual(state.calls[1].body, { type: 'partial', viewPath: '~/Views/Card.cshtml', category: 'Content', enabled: true });
  assert.equal(result.definition.category, 'Content');
  assert.equal(result.offered, true);
});

test('update-block-definition can disable a block and enable it again', async () => {
  const disabled = await succeed('update-block-definition', { alias: 'card', enabled: false });
  assert.equal(disabled.definition.enabled, false);
  assert.equal(disabled.offered, false);
  assert.equal((await succeed('get-block-definitions')).count, 1);

  const enabled = await succeed('update-block-definition', { alias: 'card', enabled: true });
  assert.equal(enabled.definition.enabled, true);
  assert.equal(enabled.offered, true);
});

test('update-block-definition can switch a block to a view component and clear its view path', async () => {
  const result = await succeed('update-block-definition', { alias: 'card', type: 'viewcomponent', viewPath: '' });

  assert.equal(result.definition.type, 'viewcomponent');
  assert.equal(result.definition.viewPath, '');
});

test('update-block-definition refuses to leave a partial without a view path', async () => {
  const text = await fail('update-block-definition', { alias: 'card', viewPath: '' });

  assert.match(text, /viewPath is required/);
  assert.deepEqual(routes(), ['GET /umbraco/blockfarmeditor/definitions/index?alias=card']);
});

test('update-block-definition reports an alias without a definition', async () => {
  const text = await fail('update-block-definition', { alias: 'missing', enabled: false });

  assert.match(text, /no definition for the alias "missing".*create-block-definition/);
});

test('update-block-definition needs something to change', async () => {
  assert.match(await fail('update-block-definition', { alias: 'card' }), /Nothing to change/);
  assert.match(await fail('update-block-definition', { enabled: true }), /alias is required/);
  assert.match(await fail('update-block-definition', { alias: 'card', category: ' ' }), /category cannot be empty/);

  assert.equal(state.signIns.length, 0);
});

test('delete-block-definition deletes by alias and returns what was deleted', async () => {
  const result = await succeed('delete-block-definition', { alias: 'card' });

  assert.deepEqual(routes(), ['DELETE /umbraco/blockfarmeditor/definitions/delete?alias=card']);
  assert.equal(result.deleted.contentTypeAlias, 'card');
  assert.deepEqual(state.definitions.map(x => x.contentTypeAlias), ['bootstrapRow']);
});

test('delete-block-definition reports an alias without a definition', async () => {
  const text = await fail('delete-block-definition', { alias: 'Card' });

  assert.match(text, /'Card' not found\. Aliases are case sensitive/);
  assert.equal(state.definitions.length, 2);
});

test('delete-block-definition reports a site whose package cannot delete', async () => {
  state.hasDelete = false;

  const text = await fail('delete-block-definition', { alias: 'card' });

  assert.match(text, /definitions\/delete was not found.*BlockFarmEditor\.Umbraco/);
});

test('delete-block-definition needs an alias', async () => {
  assert.match(await fail('delete-block-definition', {}), /alias is required/);
  assert.equal(state.signIns.length, 0);
});

test('parseEnvFile reads KEY=VALUE lines, skipping comments and unquoting values', () => {
  const values = parseEnvFile('# comment\nUMBRACO_BASE_URL=https://localhost:44391/\n\nUMBRACO_CLIENT_ID = "umbraco-back-office-mcp"\nexport UMBRACO_CLIENT_SECRET=\'a=b\'\n# UMBRACO_OTHER=1\n');

  assert.deepEqual(values, {
    UMBRACO_BASE_URL: 'https://localhost:44391/',
    UMBRACO_CLIENT_ID: 'umbraco-back-office-mcp',
    UMBRACO_CLIENT_SECRET: 'a=b'
  });
});

test('loadConfig prefers the environment and trims the trailing slash of the base URL', () => {
  const config = loadConfig([], { UMBRACO_BASE_URL: 'https://example.test//', UMBRACO_CLIENT_ID: 'id', UMBRACO_CLIENT_SECRET: 'secret' });

  assert.deepEqual(config, { baseUrl: 'https://example.test', clientId: 'id', clientSecret: 'secret' });
});
