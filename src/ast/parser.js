import Parser from 'tree-sitter';
import path from 'node:path';
import { getGrammar } from './grammars.js';
import { extractGo } from './extract_go.js';
import { extractJavaScript, extractTypeScript } from './extract_javascript.js';
import { extractPython } from './extract_python.js';
import { extractRust } from './extract_rust.js';

export const NodeKind = {
  FILE: 'FILE',
  PACKAGE: 'PACKAGE',
  FUNCTION: 'FUNCTION',
  CLASS: 'CLASS',
  INTERFACE: 'INTERFACE',
  HTTP_ROUTE: 'HTTP_ROUTE',
};

export const EdgeKind = {
  CALLS: 'CALLS',
  IMPORTS: 'IMPORTS',
  INHERITS: 'INHERITS',
  IMPLEMENTS: 'IMPLEMENTS',
  HANDLES: 'HANDLES',
  EXPORTS: 'EXPORTS',
};

const langRegistry = {
  '.js': { grammar: 'javascript', extract: extractJavaScript },
  '.jsx': { grammar: 'javascript', extract: extractJavaScript },
  '.mjs': { grammar: 'javascript', extract: extractJavaScript },
  '.ts': { grammar: 'typescript', extract: extractTypeScript },
  '.tsx': { grammar: 'tsx', extract: extractTypeScript },
  '.py': { grammar: 'python', extract: extractPython },
  '.go': { grammar: 'go', extract: extractGo },
  '.rs': { grammar: 'rust', extract: extractRust },
};

// ParseFile parses a single source file and returns extracted symbols.
export function parseFile(filePath, source) {
  const ext = path.extname(filePath).toLowerCase();
  const entry = langRegistry[ext];
  if (!entry) throw new Error(`unsupported extension: ${ext}`);

  const parser = new Parser();
  parser.setLanguage(getGrammar(entry.grammar));
  const tree = parser.parse(source.toString());

  return entry.extract(tree.rootNode, source, filePath);
}

// ─── Shared source/AST helpers ─────────────────────────────────────────────

export function nodeText(n) {
  return n ? n.text : '';
}

export function lineOf(n) {
  return n ? n.startPosition.row + 1 : 0;
}

export function lineEnd(n) {
  return n ? n.endPosition.row + 1 : 0;
}

// traverse walks every descendant node depth-first, calling fn on each.
export function traverse(n, fn) {
  if (!n) return;
  fn(n);
  for (let i = 0; i < n.childCount; i++) {
    traverse(n.child(i), fn);
  }
}

export function isUpperFirst(s) {
  return !!s && s[0] >= 'A' && s[0] <= 'Z';
}

export function hasChildType(n, type) {
  if (!n) return false;
  for (let i = 0; i < n.childCount; i++) {
    if (n.child(i).type === type) return true;
  }
  return false;
}
