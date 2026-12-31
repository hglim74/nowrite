// 01 3.3-5, D-569·D-698. `src/server/**` 파일은 첫 줄에 `import 'server-only'`를 둬서
// 클라이언트 번들이 서버 코드를 끌어오면 Next 빌드가 막히게 한다. 적용 범위(schemas.ts 예외)는 eslint.config.mjs가 정한다.

const SOURCE = 'server-only';

function isServerOnlyImport(node) {
  return (
    node.type === 'ImportDeclaration' &&
    node.source.value === SOURCE &&
    node.specifiers.length === 0 &&
    node.importKind !== 'type'
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    fixable: 'code',
    docs: { description: "src/server 파일 첫 줄에 import 'server-only'를 요구한다(01 3.3-5)." },
    messages: {
      missing: "첫 줄에 import 'server-only'가 있어야 한다(01 3.3-5).",
      notFirst: "import 'server-only'는 파일 첫 줄의 첫 문장이어야 한다(01 3.3-5).",
    },
    schema: [],
  },
  create(context) {
    return {
      Program(program) {
        const [first] = program.body;
        if (first !== undefined && isServerOnlyImport(first) && first.loc.start.line === 1) return;

        const existing = program.body.find(isServerOnlyImport);
        context.report({
          node: existing ?? program,
          loc: existing ? undefined : { line: 1, column: 0 },
          messageId: existing ? 'notFirst' : 'missing',
          fix(fixer) {
            const insert = fixer.insertTextBeforeRange([0, 0], `import '${SOURCE}';\n\n`);
            return existing ? [fixer.remove(existing), insert] : insert;
          },
        });
      },
    };
  },
};

export default rule;
