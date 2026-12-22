// Run with node --import tsx scripts/audit-ui-language.mjs [--json] [--all].
// Review candidates alongside the rendered English smoke test. An untranslated
// literal can be an internal identifier, user content or the Chinese half of a
// bilingual branch. Do not blindly rewrite matches in source.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { translateUiText } from '../src/i18n/index.tsx';

const all = process.argv.includes('--all');
const results = [];
const han = /\p{Script=Han}/u;
const labels = /^(title|aria-label|aria-description|aria-valuetext|alt|placeholder|label|description|hint|tooltip|data-tooltip|message|emptyText|emptyLabel|children|subtitle|detail|caption|summary|name)$/;
const entities = { amp:'&', quot:'"', apos:"'", lt:'<', gt:'>' };
for (const file of fs.readdirSync('src', { recursive: true })) {
  const name = file.replaceAll('\\', '/');
  if (!/\.tsx?$/.test(name) || /\.test\.|\.d\.ts$|^(i18n|qa)\//.test(name)) continue;
  const source = ts.createSourceFile(name, fs.readFileSync(path.join('src', file), 'utf8'), ts.ScriptTarget.Latest, true);
  function check(node) {
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      let value = (ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map(s => '{…}' + s.literal.text).join('') : node.text).trim();
      if (ts.isJsxText(node) || ts.isJsxAttribute(node.parent)) {
        value = value.replace(/&(amp|quot|apos|lt|gt);/g, (_, key) => entities[key]);
      }
      if (han.test(value) && han.test(translateUiText(value, 'en-US'))) {
        let p = node.parent;
        while (p && (ts.isConditionalExpression(p) || ts.isParenthesizedExpression(p) || ts.isBinaryExpression(p))) {
          if (ts.isConditionalExpression(p) && /english|locale|en-US|zh-CN|isEn\b/i.test(p.condition.getText(source))) break;
          p = p.parent;
        }
        const visible = ts.isJsxText(node) || ts.isJsxExpression(p)
          || (ts.isJsxAttribute(p) || ts.isPropertyAssignment(p)) && labels.test(p.name.getText(source))
          || ts.isCallExpression(p) && /(?:^t$|translateUiText|alert|confirm|set.*(?:Error|Notice|Status|Toast))/i.test(p.expression.getText(source));
        if (all || visible) results.push({
          file: name, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          kind: ts.isTemplateExpression(node) ? 'template' : visible ? 'ui' : 'other', value,
        });
      }
    }
    ts.forEachChild(node, check);
  }
  check(source);
}
if (process.argv.includes('--json')) console.log(JSON.stringify(results));
else {
  for (const item of results) console.log(item.file + ':' + item.line + ' [' + item.kind + '] ' + item.value.replace(/\s+/g, ' '));
  console.log(results.length + ' candidates for review');
}

