import Go from 'tree-sitter-go';
import JavaScript from 'tree-sitter-javascript';
import Python from 'tree-sitter-python';
import Rust from 'tree-sitter-rust';
import TypeScript from 'tree-sitter-typescript';

const grammars = {
  javascript: JavaScript,
  typescript: TypeScript.typescript,
  tsx: TypeScript.tsx,
  python: Python,
  go: Go,
  rust: Rust,
};

export function getGrammar(name) {
  const g = grammars[name];
  if (!g) throw new Error(`tree-sitter grammar not found: ${name}`);
  return g;
}
