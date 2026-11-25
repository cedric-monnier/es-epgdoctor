// lib/postman-export.js — builds a Postman collection + environment
// directly from the OpenAPI spec (lib/api-docs.js's own
// buildOpenApiSpec), mirroring es-adserving's own buildPostmanExports
// pattern: nothing here is hand-written per endpoint, so the exported
// collection can never drift out of sync with the real API surface —
// add an endpoint to lib/api-docs.js's own API_ENDPOINTS catalogue and
// it appears here automatically the next time this generator runs.

function requestFromOperation(path, method, operation) {
  const queryParams = (operation.parameters || []).filter((p) => p.in === 'query');
  const rawUrl = '{{baseUrl}}' + path + (queryParams.length ? '?' + queryParams.map((p) => p.name + '={{' + p.name + '}}').join('&') : '');

  const request = {
    method: method.toUpperCase(),
    header: [],
    url: {
      raw: rawUrl,
      host: ['{{baseUrl}}'],
      path: path.replace(/^\//, '').split('/'),
      query: queryParams.map((p) => ({ key: p.name, value: '{{' + p.name + '}}' })),
    },
  };

  if (operation.requestBody) {
    const example = operation.requestBody.content['application/json'].schema.example;
    request.header.push({ key: 'Content-Type', value: 'application/json' });
    request.body = { mode: 'raw', raw: JSON.stringify(example, null, 2), options: { raw: { language: 'json' } } };
  }

  return request;
}

/**
 * @param {object} spec - the OpenAPI spec from buildOpenApiSpec()
 * @returns {{collection: object, environment: object}}
 */
export function buildPostmanExports(spec) {
  // One folder per top-level resource group under /channels/* — small
  // enough at this API's current scale to keep everything in a single
  // "Channels" folder rather than over-splitting into one folder per
  // endpoint, but structured so a future group (once MCP-only or
  // other resources exist) gets its own folder the same way.
  const items = [];
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      items.push({
        name: operation.summary,
        request: requestFromOperation(path, method, operation),
        response: [],
      });
    }
  }

  const queryVarNames = new Set();
  for (const methods of Object.values(spec.paths)) {
    for (const operation of Object.values(methods)) {
      for (const p of operation.parameters || []) {
        if (p.in === 'query') queryVarNames.add(p.name);
      }
    }
  }

  const collection = {
    info: {
      name: spec.info.title,
      description: spec.info.description,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    auth: {
      type: 'bearer',
      bearer: [{ key: 'token', value: '{{apiKey}}', type: 'string' }],
    },
    variable: [
      { key: 'baseUrl', value: spec.servers[0].url, type: 'string' },
      { key: 'apiKey', value: '', type: 'string' },
      ...[...queryVarNames].sort().map((name) => ({ key: name, value: '', type: 'string' })),
    ],
    item: [{ name: 'Channels', item: items }],
    event: [
      {
        listen: 'test',
        script: { type: 'text/javascript', exec: ["pm.test('Response status is below 500', function () {", '  pm.expect(pm.response.code).to.be.below(500);', '});'] },
      },
    ],
  };

  const environment = {
    id: 'es-epgdoctor-partner-api',
    name: 'es-epgdoctor Partner API',
    values: collection.variable.map((v) => ({ key: v.key, value: v.value, type: 'default', enabled: true })),
    _postman_variable_scope: 'environment',
  };

  return { collection, environment };
}
