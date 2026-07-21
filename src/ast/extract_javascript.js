import { NodeKind, nodeText, lineOf, lineEnd, traverse, hasChildType } from './parser.js';

export function extractJavaScript(root, src, filePath) {
  return extractJS(root, src, filePath, 'javascript');
}

export function extractTypeScript(root, src, filePath) {
  return extractJS(root, src, filePath, 'typescript');
}

function extractJS(root, src, filePath, lang) {
  const symbols = [];
  const routes = [];
  const lines = src.toString().split('\n').length;
  const fileImports = [];

  traverse(root, (n) => {
    if (n.type === 'import_declaration') {
      const source = n.childForFieldName('source');
      if (source) fileImports.push(nodeText(source).replace(/^['"]|['"]$/g, ''));
    }
    if (n.type === 'call_expression') {
      const fn = n.childForFieldName('function');
      if (fn && nodeText(fn) === 'require') {
        const args = n.childForFieldName('arguments');
        if (args && args.namedChildCount > 0) {
          fileImports.push(nodeText(args.namedChild(0)).replace(/^['"]|['"]$/g, ''));
        }
      }
    }
  });

  symbols.push({
    kind: NodeKind.FILE,
    name: filePath.slice(filePath.lastIndexOf('/') + 1),
    qualified: filePath,
    lineStart: 1,
    lineEnd: lines,
    isExported: false,
    imports: fileImports,
    metadata: { path: filePath },
  });

  traverse(root, (n) => {
    switch (n.type) {
      case 'function_declaration': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const body = n.childForFieldName('body');
        const calls = jsCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `function ${name}(...)`,
          isExported: isJSExported(n),
          isAsync: hasChildType(n, 'async'),
          calls,
          metadata: { calls },
        });
        break;
      }
      case 'variable_declarator': {
        const nameNode = n.childForFieldName('name');
        const valNode = n.childForFieldName('value');
        if (!nameNode || !valNode) return;
        if (valNode.type !== 'arrow_function' && valNode.type !== 'function') return;
        const name = nodeText(nameNode);
        const body = valNode.childForFieldName('body');
        const calls = jsCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `const ${name} = (...) => {...}`,
          isExported: isJSExported(n.parent),
          isAsync: hasChildType(valNode, 'async'),
          calls,
          metadata: { calls },
        });
        break;
      }
      case 'class_declaration': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const name = nodeText(nameNode);
        const heritage = n.childForFieldName('superclass');
        const inherits = heritage ? nodeText(heritage) : '';
        symbols.push({
          kind: NodeKind.CLASS,
          name,
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: jsClassSig(name, inherits),
          isExported: isJSExported(n),
          inherits,
        });
        break;
      }
      case 'method_definition': {
        const nameNode = n.childForFieldName('name');
        if (!nameNode) return;
        const methodName = nodeText(nameNode);
        const parentClass = jsParentClass(n);
        const body = n.childForFieldName('body');
        const calls = jsCalls(body);
        symbols.push({
          kind: NodeKind.FUNCTION,
          name: methodName,
          qualified: jsQualified(parentClass, methodName),
          lineStart: lineOf(n),
          lineEnd: lineEnd(n),
          signature: `${jsQualified(parentClass, methodName)}(...)`,
          isAsync: hasChildType(n, 'async'),
          calls,
          metadata: { parentClass, calls },
        });
        break;
      }
      case 'call_expression': {
        const fn = n.childForFieldName('function');
        if (!fn) return;
        const fnText = nodeText(fn);
        const method = jsHTTPMethod(fnText);
        if (!method) return;
        const args = n.childForFieldName('arguments');
        if (!args || args.namedChildCount < 1) return;
        const rawPath = nodeText(args.namedChild(0)).replace(/^['"`]|['"`]$/g, '');
        if (!rawPath.startsWith('/')) return;
        let handlerName = '';
        if (args.namedChildCount >= 2) {
          const hn = args.namedChild(1);
          if (hn.type === 'identifier') handlerName = nodeText(hn);
        }
        routes.push({ method: method.toUpperCase(), pattern: rawPath, handlerName, lineStart: lineOf(n) });
        break;
      }
    }
  });

  return { language: lang, symbols, routes };
}

function jsCalls(body) {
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

function isJSExported(n) {
  if (!n || !n.parent) return false;
  const p = n.parent;
  return p.type === 'export_statement' || p.type === 'export_named_declaration';
}

function jsParentClass(n) {
  let cur = n.parent;
  while (cur) {
    if (cur.type === 'class_body') {
      cur = cur.parent;
      continue;
    }
    if (cur.type === 'class_declaration' || cur.type === 'class') {
      const nameNode = cur.childForFieldName('name');
      if (nameNode) return nodeText(nameNode);
    }
    break;
  }
  return '';
}

function jsQualified(cls, method) {
  return cls ? `${cls}.${method}` : method;
}

function jsClassSig(name, inherits) {
  return inherits ? `class ${name} extends ${inherits}` : `class ${name}`;
}

const jsRouteMethods = new Set(['get', 'post', 'put', 'delete', 'patch', 'options', 'head']);

function jsHTTPMethod(calleeText) {
  const idx = calleeText.lastIndexOf('.');
  if (idx < 0) return '';
  const method = calleeText.slice(idx + 1).toLowerCase();
  return jsRouteMethods.has(method) ? method : '';
}
