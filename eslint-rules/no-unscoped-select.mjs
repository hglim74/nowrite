// 01 7.7·7.8, 12 5.8 NFR-409, D-473. Drizzle DB·트랜잭션에서 직접 조회하면 owner_id 조건이 빠질 수 있으므로
// `@/db/owner-scope` 헬퍼를 거치지 않은 select 계열·관계형 쿼리 호출을 오류로 잡는다.

const SELECT_METHODS = new Set(['select', 'selectDistinct', 'selectDistinctOn', '$count']);
const RELATIONAL_METHODS = new Set(['findFirst', 'findMany']);
// PgTransaction·NodePgDatabase·NodePgTransaction은 모두 PgDatabase를 상속하지만, 기반 타입을 못 풀 때를 위해 같이 본다.
const DB_TYPE_NAMES = new Set([
  'PgDatabase',
  'NodePgDatabase',
  'PgTransaction',
  'NodePgTransaction',
]);
// 타입 정보가 없을 때(파서 서비스 없음) 쓰는 이름 기반 대체 판정.
const DB_NAMES = new Set(['db', 'tx']);
const DB_FACTORY_NAMES = new Set(['getDb']);

function propertyName(member) {
  if (!member.computed && member.property.type === 'Identifier') return member.property.name;
  if (member.property.type === 'Literal' && typeof member.property.value === 'string') {
    return member.property.value;
  }
  return null;
}

function unwrap(node) {
  let current = node;
  while (
    current.type === 'TSNonNullExpression' ||
    current.type === 'TSAsExpression' ||
    current.type === 'TSSatisfiesExpression' ||
    current.type === 'ChainExpression'
  ) {
    current = current.expression;
  }
  return current;
}

function isDbTypeName(type) {
  const symbol = type.getSymbol() ?? type.aliasSymbol;
  return symbol !== undefined && DB_TYPE_NAMES.has(symbol.getName());
}

function isDbType(checker, type, seen = new Set()) {
  if (seen.has(type)) return false;
  seen.add(type);
  if (isDbTypeName(type)) return true;
  if (type.isUnion() || type.isIntersection()) {
    return type.types.some((member) => isDbType(checker, member, seen));
  }
  // 제네릭 인스턴스(NodePgDatabase<Schema>)는 target이 클래스 선언 타입이다.
  const target = type.target ?? type;
  if (target.isClassOrInterface()) {
    return (checker.getBaseTypes(target) ?? []).some((base) => isDbType(checker, base, seen));
  }
  return false;
}

function isDbByName(node) {
  if (node.type === 'Identifier') return DB_NAMES.has(node.name);
  if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
    return DB_FACTORY_NAMES.has(node.callee.name);
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'owner_id 조건 없이 Drizzle DB·트랜잭션에서 직접 조회하는 것을 금지한다(01 7.7, NFR-409).',
    },
    schema: [],
    messages: {
      unscopedSelect:
        '`owner_id` 조건 없이 조회할 수 없습니다. `@/db/owner-scope`의 `scoped()`·`findOwned()`를 쓰세요(NFR-409).',
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const program = services?.program ?? null;
    const checker = program?.getTypeChecker() ?? null;

    function isDbReceiver(node) {
      const receiver = unwrap(node);
      if (checker === null || services.esTreeNodeToTSNodeMap === undefined) {
        return isDbByName(receiver);
      }
      const tsNode = services.esTreeNodeToTSNodeMap.get(receiver);
      return isDbType(checker, checker.getTypeAtLocation(tsNode));
    }

    // `db.with(cte).select()`의 수신 객체는 db가 아니므로 with 호출을 거슬러 올라가 본다.
    function isDbOrWithReceiver(node) {
      const receiver = unwrap(node);
      if (
        receiver.type === 'CallExpression' &&
        receiver.callee.type === 'MemberExpression' &&
        propertyName(receiver.callee) === 'with'
      ) {
        return isDbReceiver(receiver.callee.object);
      }
      return isDbReceiver(receiver);
    }

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (callee.type !== 'MemberExpression') return;
        const name = propertyName(callee);
        if (name === null) return;

        if (SELECT_METHODS.has(name)) {
          if (isDbOrWithReceiver(callee.object)) {
            context.report({ node: callee.property, messageId: 'unscopedSelect' });
          }
          return;
        }

        // `db.query.<table>.findFirst()`·`findMany()`
        if (RELATIONAL_METHODS.has(name)) {
          const table = unwrap(callee.object);
          if (table.type !== 'MemberExpression') return;
          const query = unwrap(table.object);
          if (query.type !== 'MemberExpression' || propertyName(query) !== 'query') return;
          if (isDbReceiver(query.object)) {
            context.report({ node: callee.property, messageId: 'unscopedSelect' });
          }
        }
      },
    };
  },
};

export default rule;
