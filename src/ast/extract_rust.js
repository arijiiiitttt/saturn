import { NodeKind, nodeText, lineOf, lineEnd, traverse, hasChildType } from './parser.js';

export function extractRust(root, src, filePath) {
  const symbols = [];
  const routes = [];
  const lines = src.toString().split('\n').length;

  symbols.push({
    kind: NodeKind.FILE,
    name: filePath.slice(filePath.lastIndexOf('/') + 1),
    qualified: filePath,
    lineStart: 1,
    lineEnd: lines,
    isExported: true,
    metadata: { path: filePath },
  });

  traverse(root, (n) => {
    switch (n.type) {
      case 'function_item': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const body = n.childForFieldName('body');
        const isPublic = hasChildType(n, 'visibility_modifier');
        const isAsync = hasChildType(n, 'async');
        const attrs = rustAttributes(n);
        for (const attr of attrs) {
          const r = rustRoute(attr, name, lineOf(n));
          if (r) routes.push(r);
        }
        const calls = rustCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `fn ${name}(...)`,
          isExported: isPublic,
          isAsync,
          calls,
          metadata: { attributes: attrs, calls },
        });
        break;
      }
      case 'struct_item': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const isPublic = hasChildType(n, 'visibility_modifier');
        symbols.push({
          kind: NodeKind.CLASS,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `struct ${name}`,
          isExported: isPublic,
        });
        break;
      }
      case 'impl_item': {
        const typeNode = n.childForFieldName('type');
        const traitNode = n.childForFieldName('trait');
        if (!typeNode || !traitNode) return;
        const typeName = nodeText(typeNode);
        const traitName = nodeText(traitNode);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name: `impl ${traitName} for ${typeName}`,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `impl ${traitName} for ${typeName}`,
          isExported: false,
          implements: [traitName],
          metadata: { implType: typeName, implTrait: traitName },
        });
        break;
      }
    }
  });

  return { language: 'rust', symbols, routes };
}

function rustCalls(body) {
  if (!body) return [];
  const seen = new Set();
  const calls = [];
  traverse(body, (n) => {
    if (n.type === 'call_expression') {
      const fn = n.childForFieldName('function');
      if (fn) {
        const name = nodeText(fn);
        if (!seen.has(name)) {
          seen.add(name);
          calls.push(name);
        }
      }
    }
  });
  return calls;
}

function rustAttributes(n) {
  const attrs = [];
  let cur = n.previousSibling;
  while (cur && cur.type === 'attribute_item') {
    attrs.unshift(nodeText(cur));
    cur = cur.previousSibling;
  }
  return attrs;
}

// rustRoute detects Actix-web and Axum route attributes.
function rustRoute(attr, handlerName, line) {
  for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
    const variants = [`#[${method}("`, `#[actix_web::${method}("`, `#[route("`];
    for (const prefix of variants) {
      const idx = attr.toLowerCase().indexOf(prefix);
      if (idx >= 0) {
        const rest = attr.slice(idx + prefix.length);
        const end = rest.indexOf('"');
        if (end > 0) {
          return { method: method.toUpperCase(), pattern: rest.slice(0, end), handlerName, lineStart: line };
        }
      }
    }
  }
  return null;
}
