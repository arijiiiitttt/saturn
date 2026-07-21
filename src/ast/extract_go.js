import { NodeKind, nodeText, lineOf, lineEnd, traverse, isUpperFirst } from './parser.js';

export function extractGo(root, src, filePath) {
  const symbols = [];
  const routes = [];
  const lines = src.toString().split('\n').length;

  let packageName = '';
  traverse(root, (n) => {
    if (n.type === 'package_clause') {
      for (let i = 0; i < n.childCount; i++) {
        const child = n.child(i);
        if (child.type === 'package_identifier') packageName = nodeText(child);
      }
    }
  });

  symbols.push({
    kind: NodeKind.FILE,
    name: filePath.slice(filePath.lastIndexOf('/') + 1),
    qualified: filePath,
    lineStart: 1,
    lineEnd: lines,
    isExported: true,
    metadata: { package: packageName, path: filePath },
  });

  if (packageName) {
    symbols.push({
      kind: NodeKind.PACKAGE,
      name: packageName,
      qualified: packageName,
      lineStart: 1,
      isExported: true,
    });
  }

  traverse(root, (n) => {
    switch (n.type) {
      case 'function_declaration': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const body = n.childForFieldName('body');
        const calls = goCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name,
          qualified: qualifiedGo(packageName, '', name),
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `func ${name}(...)`,
          isExported: isUpperFirst(name),
          calls,
          metadata: { package: packageName, calls },
        });
        break;
      }
      case 'method_declaration': {
        const nameNode = n.childForFieldName('name');
        const receiverNode = n.childForFieldName('receiver');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        let recv = '';
        if (receiverNode) {
          const raw = nodeText(receiverNode).replace(/^[()]+|[()]+$/g, '');
          const parts = raw.trim().split(/\s+/);
          if (parts.length >= 2) recv = parts[parts.length - 1].replace(/^\*/, '');
        }
        const body = n.childForFieldName('body');
        const calls = goCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name,
          qualified: qualifiedGo(packageName, recv, name),
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `func (${recv}) ${name}(...)`,
          isExported: isUpperFirst(name),
          calls,
          metadata: { receiver: recv, calls },
        });
        break;
      }
      case 'type_declaration': {
        for (let i = 0; i < n.childCount; i++) {
          const spec = n.child(i);
          if (spec.type !== 'type_spec') continue;
          const nameNode = spec.childForFieldName('name');
          const typeNode = spec.childForFieldName('type');
          if (!nameNode || !typeNode) continue;
          const name = nodeText(nameNode);
          if (typeNode.type !== 'struct_type' && typeNode.type !== 'interface_type') continue;
          const kind = typeNode.type === 'interface_type' ? NodeKind.INTERFACE : NodeKind.CLASS;
          symbols.push({
            kind,
            name,
            qualified: qualifiedGo(packageName, '', name),
            lineStart: lineOf(n),
            lineEnd: lineEnd(n),
            signature: `type ${name} ${typeNode.type}`,
            isExported: isUpperFirst(name),
            metadata: { package: packageName },
          });
        }
        break;
      }
      case 'call_expression': {
        const fn = n.childForFieldName('function');
        if (!fn) return;
        const fnText = nodeText(fn);
        if (!fnText.endsWith('HandleFunc') && !fnText.endsWith('Handle')) return;
        const args = n.childForFieldName('arguments');
        if (!args || args.namedChildCount < 2) return;
        const pathArg = args.namedChild(0);
        const raw = nodeText(pathArg).replace(/^["`]|["`]$/g, '');
        if (!raw.startsWith('/')) return;
        let handlerName = '';
        if (args.namedChildCount >= 2) handlerName = nodeText(args.namedChild(1));
        routes.push({ method: 'ANY', pattern: raw, handlerName, lineStart: lineOf(n) });
        break;
      }
    }
  });

  return { language: 'go', symbols, routes };
}

function qualifiedGo(pkg, receiver, name) {
  if (pkg && receiver) return `${pkg}.${receiver}.${name}`;
  if (pkg) return `${pkg}.${name}`;
  if (receiver) return `${receiver}.${name}`;
  return name;
}

function goCalls(body) {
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
