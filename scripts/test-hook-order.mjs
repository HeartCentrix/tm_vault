import assert from 'node:assert/strict';
import { ESLint } from 'eslint';
import hooks from 'eslint-plugin-react-hooks';
import ts from 'typescript-eslint';

// Independent of the general lint backlog. Check both components and custom
// hooks, including branches that the browser fixtures do not visit.
const rule = 'react-hooks/rules-of-hooks';
const eslint = new ESLint({
  overrideConfigFile: true,
  allowInlineConfig: false,
  overrideConfig: [{
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { parser: ts.parser },
    plugins: { 'react-hooks': hooks },
    rules: { [rule]: 'error' },
  }],
});
const [probe] = await eslint.lintText(`
  function Dialog({ open }: { open: boolean }) {
    if (!open) return null;
    const [item] = useState(null);
    return <span>{item}</span>;
  }
`, { filePath: 'src/HookOrderProbe.tsx' });
assert(probe.messages.some(m => m.ruleId === rule), 'Conditional hook probe went undetected');
const results = await eslint.lintFiles(['src/**/*.{ts,tsx}']);
assert(results.some(r => r.filePath.endsWith('/Recovery.tsx')), 'Recovery was skipped');
const errors = results.filter(result => result.errorCount);
if (errors.length) {
  console.error((await eslint.loadFormatter('stylish')).format(errors));
  process.exitCode = 1;
} else {
  console.log(`Hook order checked in ${results.length} files`);
}
