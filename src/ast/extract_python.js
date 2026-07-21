import { NodeKind, nodeText, lineOf, lineEnd, traverse, hasChildType } from './parser.js';

export function extractPython(root, src, filePath) {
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
      case 'function_definition': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const body = n.childForFieldName('body');
        const isAsync = hasChildType(n, 'async');
        const isPrivate = name.startsWith('_');
        const decorators = pyDecorators(n);
        for (const dec of decorators) {
          const r = pyRoute(dec, name, lineOf(n));
          if (r) routes.push(r);
        }
        const calls = pyCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `def ${name}(...)`,
          isExported: !isPrivate,
          isAsync,
          calls,
          metadata: { decorators, calls },
        });
        break;
      }
      case 'class_definition': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const bases = pyBases(n);
        const inherits = bases.length ? bases[0] : '';
        const implementsList = bases.length ? bases.slice(1) : [];
        symbols.push({
          kind: NodeKind.CLASS,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `class ${name}(${bases.join(', ')})`,
          isExported: !name.startsWith('_'),
          inherits,
          implements: implementsList,
          metadata: { bases },
        });
        break;
      }
    }
  });

  return { language: 'python', symbols, routes };
}

function pyCalls(body) {
  if (!body) return [];
  const seen = new Set();
  const calls = [];
  traverse(body, (n) => {
    if (n.type === 'call') {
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

function pyDecorators(n) {
  const decs = [];
  let cur = n.previousSibling;
  while (cur && cur.type === 'decorator') {
    decs.unshift(nodeText(cur));
    cur = cur.previousSibling;
  }
  return decs;
}

function pyBases(classNode) {
  const bases = [];
  const argsNode = classNode.childForFieldName('superclasses');
  if (!argsNode) return bases;
  traverse(argsNode, (n) => {
    if (n.type === 'identifier' || n.type === 'attribute') bases.push(nodeText(n));
  });
  return bases;
}

// pyRoute checks a decorator string for Flask/FastAPI route patterns.
function pyRoute(decorator, handlerName, line) {
  for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
    const prefix = `.${method}("`;
    const idx = decorator.toLowerCase().indexOf(prefix);
    if (idx >= 0) {
      const rest = decorator.slice(idx + prefix.length);
      const end = rest.indexOf('"');
      if (end > 0) {
        return { method: method.toUpperCase(), pattern: rest.slice(0, end), handlerName, lineStart: line };
      }
    }
  }
  const idx = decorator.indexOf('.route("');
  if (idx >= 0) {
    const rest = decorator.slice(idx + '.route("'.length);
    const end = rest.indexOf('"');
    if (end > 0) {
      return { method: 'ANY', pattern: rest.slice(0, end), handlerName, lineStart: line };
    }
  }
  return null;
}
