// Drizzle migrations import raw .sql files; babel-plugin-inline-import turns them into strings.
declare module '*.sql' {
  const sql: string;
  export default sql;
}
