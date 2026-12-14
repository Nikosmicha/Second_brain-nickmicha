//! The SQLite index (a cache rebuilt from the files). The SQL itself lives in
//! the TypeScript core; this module only runs it.

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::path::Path;

#[derive(Debug, Deserialize)]
pub struct Statement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Value>,
}

pub fn open(path: &Path) -> Result<Connection, String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Value::Number(n) => n
            .as_i64()
            .map(SqlValue::Integer)
            .unwrap_or_else(|| SqlValue::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => SqlValue::Text(s.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

fn to_json(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null | ValueRef::Blob(_) => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
    }
}

pub fn exec(conn: &Connection, sql: &str) -> Result<(), String> {
    conn.execute_batch(sql).map_err(|e| e.to_string())
}

pub fn all(conn: &Connection, sql: &str, params: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().map(str::to_string).collect();
    let rows = stmt
        .query_map(params_from_iter(params.iter().map(to_sql)), |row| {
            let mut obj = Map::new();
            for (i, name) in names.iter().enumerate() {
                obj.insert(name.clone(), to_json(row.get_ref(i)?));
            }
            Ok(obj)
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// All statements in one transaction: either all apply or none.
pub fn batch(conn: &mut Connection, statements: &[Statement]) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for s in statements {
        tx.execute(&s.sql, params_from_iter(s.params.iter().map(to_sql)))
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn fts5_is_available_and_rows_map_to_json() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join(".kos").join("index.sqlite")).unwrap();
        exec(&conn, "CREATE VIRTUAL TABLE t USING fts5(path UNINDEXED, body, tokenize = 'unicode61');").unwrap();
        batch(
            &mut conn,
            &[Statement { sql: "INSERT INTO t (path, body) VALUES (?, ?)".into(), params: vec![json!("a.md"), json!("σωματειο ενωση")] }],
        )
        .unwrap();
        let rows = all(&conn, "SELECT path, 1 AS one, 2.5 AS half FROM t WHERE t MATCH ?", &[json!("\"σωματ\"*")]).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["path"], json!("a.md"));
        assert_eq!(rows[0]["one"], json!(1));
        assert_eq!(rows[0]["half"], json!(2.5));
    }

    #[test]
    fn batch_is_all_or_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("i.sqlite")).unwrap();
        exec(&conn, "CREATE TABLE n (k TEXT PRIMARY KEY);").unwrap();
        let result = batch(
            &mut conn,
            &[
                Statement { sql: "INSERT INTO n VALUES (?)".into(), params: vec![json!("a")] },
                Statement { sql: "INSERT INTO n VALUES (?)".into(), params: vec![json!("a")] }, // duplicate → fails
            ],
        );
        assert!(result.is_err());
        assert!(all(&conn, "SELECT * FROM n", &[]).unwrap().is_empty());
    }
}
