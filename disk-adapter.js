"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync, backup } = require("node:sqlite");
const { DatabaseError } = require("./index.js");

const APPLICATION_ID = 1296127044;
const FORMAT_VERSION = 1;
const SAFE_UP_ACTIONS = new Set(["create_collection", "create_index"]);
const SAFE_DOWN_ACTIONS = new Set(["drop_collection", "drop_index"]);

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function validateCollectionName(name) {
  if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    throw new DatabaseError("INVALID_COLLECTION", "Nom de collection invalide.");
  }
}

function validateRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new DatabaseError("INVALID_RECORD", "Un enregistrement doit être un objet.");
  }
}

function quoteIdentifier(identifier) {
  if (typeof identifier !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(identifier)) {
    throw new DatabaseError("INVALID_IDENTIFIER", "Identifiant SQL local invalide.");
  }
  return "\"" + identifier + "\"";
}

function matchesField(actual, expected) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) {
    return actual === expected;
  }

  const operators = Object.keys(expected);
  const supported = new Set(["$eq", "$ne", "$in", "$gt", "$gte", "$lt", "$lte"]);
  if (!operators.length || operators.some(operator => !supported.has(operator))) {
    throw new DatabaseError("INVALID_QUERY", "Opérateur de recherche non pris en charge.", { operators });
  }

  return operators.every(operator => {
    const value = expected[operator];
    switch (operator) {
      case "$eq": return actual === value;
      case "$ne": return actual !== value;
      case "$in": return Array.isArray(value) && value.includes(actual);
      case "$gt": return actual > value;
      case "$gte": return actual >= value;
      case "$lt": return actual < value;
      case "$lte": return actual <= value;
      default: return false;
    }
  });
}

function matchesWhere(record, where) {
  if (!where) return true;
  if (typeof where !== "object" || Array.isArray(where)) {
    throw new DatabaseError("INVALID_QUERY", "Le filtre where doit être un objet.");
  }
  return Object.keys(where).every(key => matchesField(record[key], where[key]));
}

function matchesSearch(record, search) {
  if (!search) return true;
  const needle = String(search).toLocaleLowerCase();
  return Object.values(record).some(value => {
    if (value === null || value === undefined) return false;
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return text.toLocaleLowerCase().includes(needle);
  });
}

function makeIndexName(collection, field) {
  return "idx_" + collection.length + "_" + collection + "_" + field;
}

function validateMigration(migration) {
  if (!migration || typeof migration.name !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(migration.name) ||
      !Array.isArray(migration.up) || !migration.up.length ||
      !Array.isArray(migration.down) || !migration.down.length) {
    throw new DatabaseError(
      "INVALID_MIGRATION",
      "Une migration locale doit définir un nom, des opérations up et leur retour arrière down."
    );
  }

  for (const operation of migration.up) {
    if (!operation || !SAFE_UP_ACTIONS.has(operation.action)) {
      throw new DatabaseError(
        "UNSAFE_MIGRATION",
        "Les migrations locales n'acceptent que des créations additives en phase up."
      );
    }
    validateCollectionName(operation.collection);
    if (operation.action === "create_index") {
      quoteIdentifier(operation.field);
    }
  }

  for (const operation of migration.down) {
    if (!operation || !SAFE_DOWN_ACTIONS.has(operation.action)) {
      throw new DatabaseError("UNSAFE_MIGRATION", "Le retour arrière n'accepte que drop_collection et drop_index.");
    }
    validateCollectionName(operation.collection);
    if (operation.action === "drop_index") quoteIdentifier(operation.field);
  }

  const identity = operation =>
    operation.action === "create_collection" || operation.action === "drop_collection"
      ? "collection:" + operation.collection
      : "index:" + operation.collection + ":" + operation.field;
  const up = migration.up.map(identity).sort();
  const down = migration.down.map(identity).sort();
  if (up.length !== down.length || up.some((item, index) => item !== down[index])) {
    throw new DatabaseError(
      "INVALID_MIGRATION",
      "Chaque opération additive doit avoir un retour arrière correspondant."
    );
  }
}

class DiskAdapter {
  constructor(options) {
    const settings = options || {};
    if (typeof settings.filePath !== "string" || settings.filePath.trim() === "") {
      throw new DatabaseError("DATABASE_PATH_REQUIRED", "Un chemin de fichier SQLite est requis.");
    }

    this.filePath = path.resolve(settings.filePath);
    const existedBeforeOpen = fs.existsSync(this.filePath);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    this.allowedRoles = new Set(settings.allowedRoles || ["owner", "admin", "service"]);
    this.persistent = true;
    this.closed = false;
    this.db = new DatabaseSync(this.filePath, {
      timeout: Number.isInteger(settings.busyTimeoutMs) ? settings.busyTimeoutMs : 5000
    });

    try {
      const applicationId = this.db.prepare("PRAGMA application_id").get().application_id;
      const userVersion = this.db.prepare("PRAGMA user_version").get().user_version;
      const hasTables = this.db.prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1"
      ).get();
      if (applicationId !== 0 && applicationId !== APPLICATION_ID) {
        throw new DatabaseError("DATABASE_FILE_MISMATCH", "Le fichier SQLite appartient à une autre application.");
      }
      if (applicationId === 0 && existedBeforeOpen && hasTables) {
        throw new DatabaseError(
          "DATABASE_FILE_NOT_EMPTY",
          "Le fichier SQLite existant n'est pas vide et n'appartient pas à cette application."
        );
      }
      if (userVersion > FORMAT_VERSION) {
        throw new DatabaseError("DATABASE_VERSION_NEWER", "Le fichier SQLite utilise un format plus récent.");
      }
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = FULL");
      this.db.exec("PRAGMA foreign_keys = ON");
      this.db.exec("PRAGMA trusted_schema = OFF");
      this.db.exec("PRAGMA busy_timeout = " +
        (Number.isInteger(settings.busyTimeoutMs) && settings.busyTimeoutMs >= 0
          ? settings.busyTimeoutMs
          : 5000));
      this.initializeSchema();
      if (process.platform !== "win32") fs.chmodSync(this.filePath, 0o600);
    } catch (error) {
      this.db.close();
      this.closed = true;
      throw error;
    }
  }

  initializeSchema() {
    const applicationId = this.db.prepare("PRAGMA application_id").get().application_id;
    const userVersion = this.db.prepare("PRAGMA user_version").get().user_version;
    if (applicationId !== 0 && applicationId !== APPLICATION_ID) {
      throw new DatabaseError("DATABASE_FILE_MISMATCH", "Le fichier SQLite appartient à une autre application.");
    }
    if (userVersion > FORMAT_VERSION) {
      throw new DatabaseError("DATABASE_VERSION_NEWER", "Le fichier SQLite utilise un format plus récent.");
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS "_collections" (
          "name" TEXT PRIMARY KEY,
          "id_field" TEXT NOT NULL,
          "indexes_json" TEXT NOT NULL,
          "created_at" TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS "_records" (
          "collection_name" TEXT NOT NULL,
          "record_id" TEXT NOT NULL,
          "record_json" TEXT NOT NULL,
          "version" INTEGER NOT NULL,
          "created_at" TEXT NOT NULL,
          "updated_at" TEXT NOT NULL,
          PRIMARY KEY ("collection_name", "record_id"),
          FOREIGN KEY ("collection_name") REFERENCES "_collections" ("name")
        );
        CREATE TABLE IF NOT EXISTS "_record_history" (
          "collection_name" TEXT NOT NULL,
          "record_id" TEXT NOT NULL,
          "version" INTEGER NOT NULL,
          "record_json" TEXT,
          "deleted" INTEGER NOT NULL DEFAULT 0,
          "timestamp" TEXT NOT NULL,
          PRIMARY KEY ("collection_name", "record_id", "version")
        );
        CREATE TABLE IF NOT EXISTS "_audit_log" (
          "id" INTEGER PRIMARY KEY AUTOINCREMENT,
          "collection_name" TEXT NOT NULL,
          "operation" TEXT NOT NULL,
          "record_id" TEXT,
          "actor_id" TEXT,
          "timestamp" TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS "_migrations" (
          "name" TEXT PRIMARY KEY,
          "applied_at" TEXT NOT NULL,
          "definition_json" TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS "_records_collection_idx"
          ON "_records" ("collection_name");
        CREATE INDEX IF NOT EXISTS "_audit_collection_time_idx"
          ON "_audit_log" ("collection_name", "timestamp");
      `);
      this.db.exec("PRAGMA application_id = " + APPLICATION_ID);
      this.db.exec("PRAGMA user_version = " + FORMAT_VERSION);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  assertOpen() {
    if (this.closed) {
      throw new DatabaseError("DATABASE_CLOSED", "La base de données locale est fermée.");
    }
  }

  assertAdminAccess(operation, context) {
    const roles = context && context.actor && Array.isArray(context.actor.roles)
      ? context.actor.roles
      : [];
    if (!roles.some(role => role === "owner" || role === "admin")) {
      throw new DatabaseError(
        "ACCESS_DENIED",
        "L'opération administrative \"" + operation + "\" exige le rôle owner ou admin.",
        { operation }
      );
    }
  }

  atomic(callback) {
    const ownsTransaction = !this.db.isTransaction;
    if (ownsTransaction) this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      if (ownsTransaction) this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (ownsTransaction && this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    if (this.closed) return;
    if (this.db.isTransaction) {
      throw new DatabaseError("TRANSACTION_ACTIVE", "Impossible de fermer la base pendant une transaction.");
    }
    this.db.exec("PRAGMA wal_checkpoint(FULL)");
    this.db.close();
    this.closed = true;
  }

  assertAccess(collection, operation, context) {
    this.assertOpen();
    const roles = context && context.actor && Array.isArray(context.actor.roles)
      ? context.actor.roles
      : [];
    if (!roles.some(role => this.allowedRoles.has(role))) {
      throw new DatabaseError(
        "ACCESS_DENIED",
        "L'accès \"" + operation + "\" à la collection \"" + collection + "\" est refusé.",
        { operation }
      );
    }
  }

  getCollection(name) {
    this.assertOpen();
    validateCollectionName(name);
    const collection = this.db.prepare(
      "SELECT name, id_field, indexes_json FROM _collections WHERE name = ?"
    ).get(name);
    if (!collection) {
      throw new DatabaseError("COLLECTION_NOT_FOUND", "La collection \"" + name + "\" est introuvable.");
    }
    return {
      name: collection.name,
      idField: collection.id_field,
      indexes: JSON.parse(collection.indexes_json)
    };
  }

  createCollection(name, options) {
    this.assertOpen();
    validateCollectionName(name);
    const settings = options || {};
    const idField = settings.idField || "id";
    const indexes = Array.from(new Set(settings.indexes || []));
    quoteIdentifier(idField);
    indexes.forEach(quoteIdentifier);

    indexes.forEach(quoteIdentifier);

    return this.atomic(() => {
      try {
        this.db.prepare(
          "INSERT INTO _collections (name, id_field, indexes_json, created_at) VALUES (?, ?, ?, ?)"
        ).run(name, idField, JSON.stringify(indexes), new Date().toISOString());
      } catch (error) {
        if (String(error.message).includes("UNIQUE")) {
          throw new DatabaseError("COLLECTION_EXISTS", "La collection \"" + name + "\" existe déjà.");
        }
        throw error;
      }

      for (const field of indexes) this.createIndex(name, field);
      return { name, idField, indexes };
    });
  }

  createIndex(collectionName, field) {
    const collection = this.getCollection(collectionName);
    const checkedField = quoteIdentifier(field);
    const indexName = quoteIdentifier(makeIndexName(collectionName, field));
    return this.atomic(() => {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS " + indexName +
        " ON \"_records\" (\"collection_name\", json_extract(\"record_json\", '$." + field + "'))"
      );
      if (!collection.indexes.includes(field)) {
        const indexes = collection.indexes.concat(field);
        this.db.prepare("UPDATE _collections SET indexes_json = ? WHERE name = ?")
          .run(JSON.stringify(indexes), collectionName);
      }
      return checkedField;
    });
  }

  recordAudit(collection, operation, recordId, context) {
    this.db.prepare(
      "INSERT INTO _audit_log (collection_name, operation, record_id, actor_id, timestamp) VALUES (?, ?, ?, ?, ?)"
    ).run(
      collection,
      operation,
      recordId === undefined ? null : String(recordId),
      context && context.actor ? context.actor.id || null : null,
      new Date().toISOString()
    );
  }

  put(collectionName, record, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    validateRecord(record);
    this.assertAccess(collectionName, "write", context);
    const collection = this.getCollection(collectionName);
    const id = record[collection.idField] || randomUUID();
    const current = this.db.prepare(
      "SELECT record_json, version, created_at FROM _records WHERE collection_name = ? AND record_id = ?"
    ).get(collectionName, String(id));
    const stored = clone(record);
    stored[collection.idField] = id;
    const timestamp = new Date().toISOString();
    const version = current ? current.version + 1 : 1;

    this.atomic(() => {
      this.db.prepare(
        "INSERT INTO _record_history (collection_name, record_id, version, record_json, deleted, timestamp) " +
        "VALUES (?, ?, ?, ?, 0, ?)"
      ).run(
        collectionName,
        String(id),
        version,
        current ? current.record_json : null,
        timestamp
      );
      this.db.prepare(
        "INSERT INTO _records (collection_name, record_id, record_json, version, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(collection_name, record_id) DO UPDATE SET " +
        "record_json = excluded.record_json, version = excluded.version, updated_at = excluded.updated_at"
      ).run(
        collectionName,
        String(id),
        JSON.stringify(stored),
        version,
        current ? current.created_at : timestamp,
        timestamp
      );
      this.recordAudit(collectionName, current ? "update" : "create", id, context);
    });
    return clone(stored);
  }

  get(collectionName, id, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    this.assertAccess(collectionName, "read", context);
    const collection = this.getCollection(collectionName);
    const row = this.db.prepare(
      "SELECT record_json FROM _records WHERE collection_name = ? AND record_id = ?"
    ).get(collectionName, String(id));
    return row ? JSON.parse(row.record_json) : null;
  }

  list(collectionName, options, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    this.assertAccess(collectionName, "read", context);
    const collection = this.getCollection(collectionName);
    const query = options || {};
    let rows;
    const equalityIndex = query.where && Object.entries(query.where).find(([field, expected]) =>
      collection.indexes.includes(field) &&
      (expected === null || ["string", "number", "bigint"].includes(typeof expected) ||
       (expected && typeof expected === "object" && !Array.isArray(expected) &&
        Object.keys(expected).length === 1 && Object.prototype.hasOwnProperty.call(expected, "$eq") &&
        ["string", "number", "bigint"].includes(typeof expected.$eq))) &&
      (!expected || typeof expected !== "object" || Array.isArray(expected) ||
       (Object.keys(expected).length === 1 && Object.prototype.hasOwnProperty.call(expected, "$eq")))
    );

    if (equalityIndex) {
      const [field, condition] = equalityIndex;
      quoteIdentifier(field);
      const value = condition && typeof condition === "object" && !Array.isArray(condition)
        ? condition.$eq
        : condition;
      rows = this.db.prepare(
        "SELECT record_json FROM _records WHERE collection_name = ? AND " +
        "json_extract(record_json, '$." + field + "') = ?"
      ).all(collectionName, value);
    } else {
      rows = this.db.prepare(
        "SELECT record_json FROM _records WHERE collection_name = ?"
      ).all(collectionName);
    }

    let records = rows.map(row => JSON.parse(row.record_json)).filter(record =>
      matchesWhere(record, query.where) && matchesSearch(record, query.search)
    );
    if (query.orderBy) {
      const direction = query.direction === "desc" ? -1 : 1;
      records.sort((left, right) => {
        if (left[query.orderBy] === right[query.orderBy]) return 0;
        return left[query.orderBy] > right[query.orderBy] ? direction : -direction;
      });
    }
    const offset = Number.isInteger(query.offset) && query.offset > 0 ? query.offset : 0;
    const limit = Number.isInteger(query.limit) && query.limit >= 0 ? query.limit : records.length;
    return clone(records.slice(offset, offset + limit));
  }

  update(collectionName, id, patch, context) {
    this.assertOpen();
    validateRecord(patch);
    this.assertAccess(collectionName, "write", context);
    const collection = this.getCollection(collectionName);
    const current = this.get(collectionName, id, context);
    if (!current) {
      throw new DatabaseError("RECORD_NOT_FOUND", "Enregistrement introuvable.", { collectionName, id });
    }
    if (Object.prototype.hasOwnProperty.call(patch, collection.idField) &&
        patch[collection.idField] !== current[collection.idField]) {
      throw new DatabaseError("IDENTIFIER_IMMUTABLE", "L'identifiant d'un enregistrement ne peut pas être modifié.");
    }
    return this.put(collectionName, Object.assign({}, current, patch), context);
  }

  delete(collectionName, id, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    this.assertAccess(collectionName, "delete", context);
    const current = this.get(collectionName, id, context);
    if (!current) {
      throw new DatabaseError("RECORD_NOT_FOUND", "Enregistrement introuvable.", { collectionName, id });
    }
    const collection = this.getCollection(collectionName);
    const latestVersion = this.db.prepare(
      "SELECT COALESCE(MAX(version), 0) AS version FROM _record_history " +
      "WHERE collection_name = ? AND record_id = ?"
    ).get(collectionName, String(id)).version;
    const version = latestVersion + 1;
    const timestamp = new Date().toISOString();
    this.atomic(() => {
      this.db.prepare(
        "INSERT INTO _record_history (collection_name, record_id, version, record_json, deleted, timestamp) " +
        "VALUES (?, ?, ?, ?, 1, ?)"
      ).run(collectionName, String(id), version, JSON.stringify(current), timestamp);
      this.db.prepare("DELETE FROM _records WHERE collection_name = ? AND record_id = ?")
        .run(collectionName, String(id));
      this.recordAudit(collectionName, "delete", id, context);
    });
    return current;
  }

  getHistory(collectionName, id, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    this.assertAccess(collectionName, "read", context);
    this.getCollection(collectionName);
    return this.db.prepare(
      "SELECT version, record_json AS recordJson, deleted, timestamp FROM _record_history " +
      "WHERE collection_name = ? AND record_id = ? ORDER BY version"
    ).all(collectionName, String(id)).map(row => ({
      version: row.version,
      record: row.recordJson === null ? null : JSON.parse(row.recordJson),
      deleted: Boolean(row.deleted),
      timestamp: row.timestamp
    }));
  }

  getAuditLog(collectionName, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    this.assertAccess(collectionName, "audit", context);
    this.getCollection(collectionName);
    return this.db.prepare(
      "SELECT operation, record_id AS recordId, actor_id AS actorId, timestamp " +
      "FROM _audit_log WHERE collection_name = ? ORDER BY id"
    ).all(collectionName).map(row => ({
      operation: row.operation,
      recordId: row.recordId,
      actorId: row.actorId,
      timestamp: row.timestamp
    }));
  }

  transaction(collectionName, callback, context) {
    this.assertOpen();
    validateCollectionName(collectionName);
    if (typeof callback !== "function" ||
        (callback.constructor && callback.constructor.name === "AsyncFunction")) {
      throw new DatabaseError("INVALID_TRANSACTION", "La transaction doit être une fonction synchrone.");
    }
    this.assertAccess(collectionName, "transaction", context);
    this.getCollection(collectionName);
    this.db.exec("BEGIN IMMEDIATE");
    let active = true;
    const ensureActive = () => {
      if (!active) {
        throw new DatabaseError("TRANSACTION_CLOSED", "La transaction est terminée.");
      }
    };
    const transaction = Object.freeze({
      put: record => { ensureActive(); return this.put(collectionName, record, context); },
      get: id => { ensureActive(); return this.get(collectionName, id, context); },
      list: options => { ensureActive(); return this.list(collectionName, options, context); },
      update: (id, patch) => { ensureActive(); return this.update(collectionName, id, patch, context); },
      delete: id => { ensureActive(); return this.delete(collectionName, id, context); }
    });

    try {
      const result = callback(transaction);
      if (result && typeof result.then === "function") {
        active = false;
        this.db.exec("ROLLBACK");
        Promise.resolve(result).catch(() => {});
        throw new DatabaseError(
          "ASYNC_TRANSACTION_NOT_SUPPORTED",
          "Les transactions disque doivent être synchrones pour garantir leur atomicité."
        );
      }
      active = false;
      this.db.exec("COMMIT");
      return clone(result);
    } catch (error) {
      active = false;
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async backup(destinationPath, context) {
    this.assertOpen();
    this.assertAdminAccess("backup", context);
    if (typeof destinationPath !== "string" || destinationPath.trim() === "") {
      throw new DatabaseError("BACKUP_PATH_REQUIRED", "Un chemin de sauvegarde est requis.");
    }
    const destination = path.resolve(destinationPath);
    if (destination === this.filePath) {
      throw new DatabaseError("INVALID_BACKUP_PATH", "La sauvegarde doit être un fichier distinct.");
    }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (fs.existsSync(destination)) {
      throw new DatabaseError("BACKUP_ALREADY_EXISTS", "Le fichier de sauvegarde existe déjà.");
    }
    await backup(this.db, destination);
    if (process.platform !== "win32") fs.chmodSync(destination, 0o600);
    const check = new DatabaseSync(destination, { readOnly: true });
    try {
      const integrity = check.prepare("PRAGMA integrity_check").get();
      const appId = check.prepare("PRAGMA application_id").get().application_id;
      if (integrity.integrity_check !== "ok" || appId !== APPLICATION_ID) {
        throw new DatabaseError("BACKUP_VERIFICATION_FAILED", "La vérification de sauvegarde a échoué.");
      }
    } finally {
      check.close();
    }
    return {
      path: destination,
      size: fs.statSync(destination).size,
      verified: true,
      createdAt: new Date().toISOString()
    };
  }

  async restore(sourcePath, options, context) {
    this.assertOpen();
    this.assertAdminAccess("restore", context);
    if (typeof sourcePath !== "string" || sourcePath.trim() === "") {
      throw new DatabaseError("RESTORE_PATH_REQUIRED", "Un fichier de sauvegarde est requis.");
    }
    const source = path.resolve(sourcePath);
    if (source === this.filePath || !fs.existsSync(source)) {
      throw new DatabaseError("INVALID_BACKUP_PATH", "Le fichier de sauvegarde est introuvable ou correspond à la base active.");
    }
    const settings = options || {};
    if (settings.replaceExisting === true) {
      throw new DatabaseError(
        "DESTRUCTIVE_RESTORE_DISABLED",
        "La restauration par remplacement est désactivée pour protéger les données locales existantes."
      );
    }
    const sourceDb = new DatabaseSync(source, { readOnly: true });
    let data;
    try {
      const integrity = sourceDb.prepare("PRAGMA integrity_check").get();
      const appId = sourceDb.prepare("PRAGMA application_id").get().application_id;
      if (integrity.integrity_check !== "ok" || appId !== APPLICATION_ID) {
        throw new DatabaseError("INVALID_BACKUP", "La sauvegarde SQLite est invalide.");
      }
      const version = sourceDb.prepare("PRAGMA user_version").get().user_version;
      if (version !== FORMAT_VERSION) {
        throw new DatabaseError("INVALID_BACKUP_VERSION", "La version de sauvegarde n'est pas compatible.");
      }
      data = {
        collections: sourceDb.prepare(
          "SELECT name, id_field, indexes_json FROM _collections ORDER BY name"
        ).all(),
        records: sourceDb.prepare(
          "SELECT collection_name, record_id, record_json, version, created_at, updated_at FROM _records"
        ).all(),
        histories: sourceDb.prepare(
          "SELECT collection_name, record_id, version, record_json, deleted, timestamp FROM _record_history"
        ).all(),
        audit: sourceDb.prepare(
          "SELECT collection_name, operation, record_id, actor_id, timestamp FROM _audit_log"
        ).all()
      };
    } finally {
      sourceDb.close();
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const collection of data.collections) {
        const existing = this.db.prepare(
          "SELECT id_field, indexes_json FROM _collections WHERE name = ?"
        ).get(collection.name);
        if (existing && existing.id_field !== collection.id_field) {
          throw new DatabaseError("BACKUP_CONFLICT", "Le champ identifiant de la collection est incompatible.", {
            collection: collection.name
          });
        }
        if (!existing) {
          this.db.prepare(
            "INSERT INTO _collections (name, id_field, indexes_json, created_at) VALUES (?, ?, ?, ?)"
          ).run(collection.name, collection.id_field, collection.indexes_json, new Date().toISOString());
        }
        const currentIndexes = existing ? JSON.parse(existing.indexes_json) : [];
        for (const field of JSON.parse(collection.indexes_json)) {
          if (!currentIndexes.includes(field)) this.createIndex(collection.name, field);
        }
      }

      const backupRecordKeys = new Set([
        ...data.records.map(record => JSON.stringify([record.collection_name, record.record_id])),
        ...data.histories.map(history => JSON.stringify([history.collection_name, history.record_id]))
      ]);
      const conflictingRecordKeys = new Set();
      for (const key of backupRecordKeys) {
        const [collectionName, recordId] = JSON.parse(key);
        const hasRecord = this.db.prepare(
          "SELECT 1 FROM _records WHERE collection_name = ? AND record_id = ?"
        ).get(collectionName, recordId);
        const hasHistory = this.db.prepare(
          "SELECT 1 FROM _record_history WHERE collection_name = ? AND record_id = ? LIMIT 1"
        ).get(collectionName, recordId);
        if (hasRecord || hasHistory) conflictingRecordKeys.add(key);
      }

      let restoredRecords = 0;
      for (const record of data.records) {
        const key = JSON.stringify([record.collection_name, record.record_id]);
        if (conflictingRecordKeys.has(key)) continue;
        this.db.prepare(
          "INSERT INTO _records (collection_name, record_id, record_json, version, created_at, updated_at) " +
          "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(collection_name, record_id) DO UPDATE SET " +
          "record_json = excluded.record_json, version = excluded.version, " +
          "created_at = excluded.created_at, updated_at = excluded.updated_at"
        ).run(
          record.collection_name,
          record.record_id,
          record.record_json,
          record.version,
          record.created_at,
          record.updated_at
        );
        restoredRecords += 1;
      }

      for (const history of data.histories) {
        const key = JSON.stringify([history.collection_name, history.record_id]);
        if (conflictingRecordKeys.has(key)) continue;
        this.db.prepare(
          "INSERT OR IGNORE INTO _record_history " +
          "(collection_name, record_id, version, record_json, deleted, timestamp) VALUES (?, ?, ?, ?, ?, ?)"
        ).run(
          history.collection_name,
          history.record_id,
          history.version,
          history.record_json,
          history.deleted,
          history.timestamp
        );
      }
      for (const entry of data.audit) {
        const duplicate = this.db.prepare(
          "SELECT 1 FROM _audit_log WHERE collection_name = ? AND operation = ? " +
          "AND record_id IS ? AND actor_id IS ? AND timestamp = ? LIMIT 1"
        ).get(
          entry.collection_name,
          entry.operation,
          entry.record_id,
          entry.actor_id,
          entry.timestamp
        );
        if (!duplicate) {
          this.db.prepare(
            "INSERT INTO _audit_log (collection_name, operation, record_id, actor_id, timestamp) " +
            "VALUES (?, ?, ?, ?, ?)"
          ).run(
            entry.collection_name,
            entry.operation,
            entry.record_id,
            entry.actor_id,
            entry.timestamp
          );
        }
      }

      this.db.exec("COMMIT");
      return {
        mode: "merge",
        restoredCollections: data.collections.length,
        restoredRecords
      };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  applyMigration(migration, context) {
    this.assertOpen();
    this.assertAdminAccess("migration", context);
    validateMigration(migration);
    if (this.db.prepare("SELECT 1 FROM _migrations WHERE name = ?").get(migration.name)) {
      throw new DatabaseError("MIGRATION_EXISTS", "Cette migration est déjà appliquée.", {
        name: migration.name
      });
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      migration.up.forEach(operation => this.applyOperation(operation, "up"));
      this.db.prepare(
        "INSERT INTO _migrations (name, applied_at, definition_json) VALUES (?, ?, ?)"
      ).run(migration.name, new Date().toISOString(), JSON.stringify(migration));
      this.db.exec("COMMIT");
      return { name: migration.name, state: "applied" };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  rollbackMigration(name, context) {
    this.assertOpen();
    this.assertAdminAccess("migration_rollback", context);
    const row = this.db.prepare(
      "SELECT definition_json FROM _migrations WHERE name = ?"
    ).get(name);
    if (!row) {
      throw new DatabaseError("MIGRATION_NOT_APPLIED", "La migration n'est pas appliquée.", { name });
    }
    const migration = JSON.parse(row.definition_json);
    validateMigration(migration);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const operation of migration.down) this.applyOperation(operation, "down");
      this.db.prepare("DELETE FROM _migrations WHERE name = ?").run(name);
      this.db.exec("COMMIT");
      return { name, state: "rolled_back" };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  applyOperation(operation, direction) {
    if (direction === "up" && operation.action === "create_collection") {
      this.createCollection(operation.collection, {
        idField: operation.idField || "id",
        indexes: operation.indexes || []
      });
      return;
    }
    if (direction === "up" && operation.action === "create_index") {
      this.createIndex(operation.collection, operation.field);
      return;
    }
    if (direction === "down" && operation.action === "drop_index") {
      const collection = this.getCollection(operation.collection);
      const indexName = quoteIdentifier(makeIndexName(operation.collection, operation.field));
      this.db.exec("DROP INDEX IF EXISTS " + indexName);
      this.db.prepare("UPDATE _collections SET indexes_json = ? WHERE name = ?")
        .run(JSON.stringify(collection.indexes.filter(field => field !== operation.field)), operation.collection);
      return;
    }
    if (direction === "down" && operation.action === "drop_collection") {
      this.getCollection(operation.collection);
      const containsRecords = this.db.prepare(
        "SELECT 1 FROM _records WHERE collection_name = ? LIMIT 1"
      ).get(operation.collection);
      const containsHistory = this.db.prepare(
        "SELECT 1 FROM _record_history WHERE collection_name = ? LIMIT 1"
      ).get(operation.collection);
      const containsAudit = this.db.prepare(
        "SELECT 1 FROM _audit_log WHERE collection_name = ? LIMIT 1"
      ).get(operation.collection);
      if (containsRecords || containsHistory || containsAudit) {
        throw new DatabaseError(
          "MIGRATION_ROLLBACK_BLOCKED",
          "Le rollback est bloqué car la collection contient des données ou un historique.",
          { collection: operation.collection }
        );
      }
      this.db.prepare("DELETE FROM _collections WHERE name = ?").run(operation.collection);
      return;
    }
    throw new DatabaseError("UNSAFE_MIGRATION", "Opération de migration inconnue.");
  }

  listMigrations() {
    this.assertOpen();
    return this.db.prepare(
      "SELECT name, applied_at AS appliedAt FROM _migrations ORDER BY applied_at, name"
    ).all();
  }
}

module.exports = Object.freeze({
  version: "0.3.0",
  DiskAdapter
});
