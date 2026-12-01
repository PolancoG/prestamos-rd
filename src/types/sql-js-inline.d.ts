/**
 * The inline build of sql.js embeds the WASM payload and has no type
 * declaration of its own. It exposes exactly the same API as the main entry.
 */
declare module 'sql.js/dist/sql-wasm-inline.js' {
  import type { SqlJsStatic } from 'sql.js';
  const initSqlJs: (config?: unknown) => Promise<SqlJsStatic>;
  export default initSqlJs;
}
