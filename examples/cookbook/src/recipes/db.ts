import { Database, command, HookResult } from "@s2script/sdk";

/**
 * The same Database API drives SQLite, MySQL, and Postgres alike — only
 * the connection config (resolved by name from the operator's config) differs.
 * Every call is off-thread behind a Promise, so none of this ever blocks the
 * tick; the frame counter below proves it advances while a query is in flight.
 *
 *   sm_db          round-trip the local SQLite "demo" connection; proves the
 *                  primitive persists across a server restart.
 *   sm_db_remote   round-trip the operator-configured "stats" (mysql) + "prefs"
 *                  (postgres) connections; checks a BIGINT reads back as a
 *                  decimal string.
 */
let frames = 0;

export const name = "db";
export const describe = "round-trip SQLite (sm_db) or operator-configured mysql/postgres (sm_db_remote)";

export function OnGameFrame(): void { frames += 1; }

export function OnPluginStart(): void {
  command("sm_db", (cmd) => {
    cmd.reply("querying SQLite…");
    // The body catches its own errors, so this promise cannot reject.
    void (async () => {
      try {
        const db = await Database.open("demo");
        await db.execute("CREATE TABLE IF NOT EXISTS boots (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT)");
        const res = await db.execute("INSERT INTO boots (at) VALUES (?)", ["load"]);
        const rows = await db.query("SELECT COUNT(*) AS n FROM boots", []);
        const n = rows.length ? rows[0].n : 0;
        console.log("[cookbook] db: inserted id=" + res.lastInsertId + " total boots=" + n);
        cmd.reply(`sqlite ok — inserted id=${res.lastInsertId} total boots=${n}`);
        await db.close();
      } catch (e) {
        console.log("[cookbook] db ERROR: " + String(e));
        cmd.reply("sqlite ERROR: " + String(e));
      }
    })();
    return HookResult.Handled;
  });

  // sid is a BIGINT literal (not a bound string): Postgres is strictly typed and rejects a
  // text-bound param into a BIGINT column (MySQL coerces; PG does not). Binding a big value into
  // a PG bigint needs a number (precision-limited), a `?::bigint` cast, or — as here — a SQL literal.
  async function exercise(name: string, autoInc: string): Promise<void> {
    try {
      const db = await Database.open(name);
      await db.execute(`CREATE TABLE IF NOT EXISTS demo (id ${autoInc}, sid BIGINT, note TEXT)`);
      const before = frames;
      await db.execute("INSERT INTO demo (sid, note) VALUES (76561199000000001, ?)", ["hello from " + name]);
      const rows = await db.query("SELECT sid, note FROM demo ORDER BY id DESC LIMIT 1");
      const sid = rows.length ? rows[0].sid : null;
      console.log(`[cookbook] db_remote ${name}: rows=${rows.length} sid=${JSON.stringify(sid)} typeof=${typeof sid} frames+=${frames - before}`);
      await db.close();
    } catch (e) {
      console.log(`[cookbook] db_remote ${name}: ERROR ${e}`);
    }
  }

  command("sm_db_remote", (cmd) => {
    cmd.reply("exercising mysql + postgres — watch the log");
    // exercise() catches its own errors, so these promises cannot reject.
    void exercise("stats", "INT AUTO_INCREMENT PRIMARY KEY"); // mysql
    void exercise("prefs", "SERIAL PRIMARY KEY");
    return HookResult.Handled;              // postgres
  });
}
