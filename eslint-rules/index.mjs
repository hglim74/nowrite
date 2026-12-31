// 로컬 ESLint 플러그인(01 7.8, D-473). eslint.config.mjs에서 `plugins: { nowrite }`로 등록한다.
import noUnscopedSelect from './no-unscoped-select.mjs';
import serverOnlyFirst from './server-only-first.mjs';

const plugin = {
  meta: { name: 'nowrite' },
  rules: {
    'no-unscoped-select': noUnscopedSelect,
    'server-only-first': serverOnlyFirst,
  },
};

export default plugin;
