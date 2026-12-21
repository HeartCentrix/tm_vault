// Load the real frontend services in standalone regressions. Use the
// project's TypeScript compiler so Node builds without type stripping work.
import ts from 'typescript';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL) {
    const asIs = new URL(specifier, context.parentURL);
    if (!existsSync(asIs)) {
      for (const ext of ['.ts', '.tsx']) {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (existsSync(candidate)) {
          return { url: candidate.href, format: 'module', shortCircuit: true };
        }
      }
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith(new URL('../src/', import.meta.url).href) || !/\.tsx?$/.test(url)) {
    return nextLoad(url, context);
  }
  const input = await readFile(new URL(url), 'utf8');
  const { outputText } = ts.transpileModule(input.replaceAll('import.meta.env', '({})'), {
    fileName: new URL(url).pathname,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}
