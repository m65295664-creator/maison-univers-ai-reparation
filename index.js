(function attachDatabase(root, factory) {
  "use strict";

  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.MaisonUniversDatabase = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function createDatabaseApi() {
  "use strict";

  class DatabaseError extends Error {
    constructor(code, message, details) {
      super(message);
      this.name = "MaisonUniversDatabaseError";
      this.code = code;

      if (details !== undefined) {
        this.details = details;
      }
    }
  }

  function clone(value) {
    if (value === undefined) {
      return undefined;
    }

    if (typeof structuredClone === "function") {
      return structuredClone(value);
    }

    return JSON.parse(JSON.stringify(value));
  }

  function createId(prefix) {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }

    return (prefix || "record") + "_" + Date.now().toString(36) + "_" +
      Math.random().toString(36).slice(2, 12);
  }

  function validateCollectionName(name) {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
      throw new DatabaseError(
        "INVALID_COLLECTION",
        "Le nom de collection doit commencer par une lettre et contenir uniquement des lettres, chiffres ou _."
      );
    }
  }

  function validateRecord(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new DatabaseError("INVALID_RECORD", "Un enregistrement doit être un objet.");
    }
  }

  function encodeIndexValue(value) {
    return JSON.stringify(value);
  }

  function matchesField(actual, expected) {
    if (!expected || typeof expected !== "object" || Array.isArray(expected)) {
      return actual === expected;
    }

    const operators = Object.keys(expected);
    const supported = new Set(["$eq", "$ne", "$in", "$gt", "$gte", "$lt", "$lte"]);

    if (!operators.length || operators.some(operator => !supported.has(operator))) {
      throw new DatabaseError("INVALID_QUERY", "Opérateur de recherche non pris en charge.", {
        operators
      });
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
    if (!where) {
      return true;
    }

    if (typeof where !== "object" || Array.isArray(where)) {
      throw new DatabaseError("INVALID_QUERY", "Le filtre where doit être un objet.");
    }

    return Object.keys(where).every(key => matchesField(record[key], where[key]));
  }

  function matchesSearch(record, search) {
    if (!search) {
      return true;
    }

    const text = String(search).toLocaleLowerCase();
    return Object.values(record).some(value => {
      if (value === null || value === undefined) {
        return false;
      }

      const searchable = typeof value === "object" ? JSON.stringify(value) : String(value);
      return searchable.toLocaleLowerCase().includes(text);
    });
  }

  function cloneCollection(collection) {
    return {
      idField: collection.idField,
      indexes: new Set(collection.indexes),
      records: new Map(clone(Array.from(collection.records.entries()))),
      versions: new Map(clone(Array.from(collection.versions.entries()))),
      audit: clone(collection.audit),
      indexData: new Map(
        Array.from(collection.indexData.entries()).map(([field, valueMap]) => [
          field,
          new Map(Array.from(valueMap.entries()).map(([key, ids]) => [key, new Set(ids)]))
        ])
      )
    };
  }

  class MemoryAdapter {
    constructor(options) {
      const settings = options || {};
      this.collections = new Map();
      this.allowedRoles = new Set(settings.allowedRoles || ["owner", "admin", "service"]);
    }

    createCollection(name, options) {
      validateCollectionName(name);

      if (this.collections.has(name)) {
        throw new DatabaseError("COLLECTION_EXISTS", "La collection \"" + name + "\" existe déjà.");
      }

      const settings = options || {};
      const idField = settings.idField || "id";
      const indexes = new Set(settings.indexes || []);

      if (typeof idField !== "string" || idField.trim() === "") {
        throw new DatabaseError("INVALID_COLLECTION", "Le champ identifiant doit être une chaîne non vide.");
      }

      indexes.forEach(field => {
        if (typeof field !== "string" || field.trim() === "") {
          throw new DatabaseError("INVALID_INDEX", "Un index doit cibler un champ non vide.");
        }
      });

      const collection = {
        idField,
        indexes,
        records: new Map(),
        versions: new Map(),
        audit: [],
        indexData: new Map()
      };

      indexes.forEach(field => collection.indexData.set(field, new Map()));
      this.collections.set(name, collection);
      return { name, idField, indexes: Array.from(indexes) };
    }

    getCollection(name) {
      const collection = this.collections.get(name);

      if (!collection) {
        throw new DatabaseError("COLLECTION_NOT_FOUND", "La collection \"" + name + "\" est introuvable.");
      }

      return collection;
    }

    assertAccess(name, operation, context) {
      const roles = context && context.actor && Array.isArray(context.actor.roles)
        ? context.actor.roles
        : [];
      const permitted = roles.some(role => this.allowedRoles.has(role));

      if (!permitted) {
        throw new DatabaseError(
          "ACCESS_DENIED",
          "L'accès \"" + operation + "\" à la collection \"" + name + "\" est refusé.",
          { operation }
        );
      }
    }

    updateIndex(collection, record, id, add) {
      collection.indexes.forEach(field => {
        const value = record[field];
        if (value === undefined) return;
        const key = encodeIndexValue(value);
        const values = collection.indexData.get(field);
        let ids = values.get(key);

        if (add) {
          if (!ids) {
            ids = new Set();
            values.set(key, ids);
          }
          ids.add(id);
          return;
        }

        if (ids) {
          ids.delete(id);
          if (ids.size === 0) values.delete(key);
        }
      });
    }

    recordAudit(collection, operation, recordId, context) {
      collection.audit.push({
        operation,
        recordId,
        actorId: context && context.actor ? context.actor.id || null : null,
        timestamp: new Date().toISOString()
      });

      if (collection.audit.length > 10000) {
        collection.audit.splice(0, collection.audit.length - 10000);
      }
    }

    put(collectionName, record, context) {
      validateCollectionName(collectionName);
      validateRecord(record);
      this.assertAccess(collectionName, "write", context);
      const collection = this.getCollection(collectionName);
      const idField = collection.idField;
      const id = record[idField] || createId(collectionName);
      const stored = clone(record);
      stored[idField] = id;
      const previous = collection.records.get(id);
      const history = collection.versions.get(id) || [];
      const version = history.length + 1;

      if (previous) this.updateIndex(collection, previous, id, false);
      history.push({
        version,
        record: clone(previous || null),
        timestamp: new Date().toISOString()
      });
      collection.records.set(id, stored);
      collection.versions.set(id, history);
      this.updateIndex(collection, stored, id, true);
      this.recordAudit(collection, previous ? "update" : "create", id, context);
      return clone(stored);
    }

    get(collectionName, id, context) {
      validateCollectionName(collectionName);
      this.assertAccess(collectionName, "read", context);
      const record = this.getCollection(collectionName).records.get(id);
      return record ? clone(record) : null;
    }

    list(collectionName, options, context) {
      validateCollectionName(collectionName);
      this.assertAccess(collectionName, "read", context);
      const collection = this.getCollection(collectionName);
      const query = options || {};
      let candidates = null;

      if (query.where && typeof query.where === "object" && !Array.isArray(query.where)) {
        for (const [field, expected] of Object.entries(query.where)) {
          const index = collection.indexData.get(field);
          const isEquality = !expected || typeof expected !== "object" || Array.isArray(expected) ||
            (Object.keys(expected).length === 1 && Object.prototype.hasOwnProperty.call(expected, "$eq"));

          if (!index || !isEquality) continue;
          const value = expected && typeof expected === "object" && !Array.isArray(expected)
            ? expected.$eq
            : expected;
          candidates = index.get(encodeIndexValue(value)) || new Set();
          break;
        }
      }

      const records = candidates
        ? Array.from(candidates, id => collection.records.get(id)).filter(Boolean)
        : Array.from(collection.records.values());
      let results = records.filter(record =>
        matchesWhere(record, query.where) && matchesSearch(record, query.search)
      );

      if (query.orderBy) {
        const direction = query.direction === "desc" ? -1 : 1;
        results.sort((left, right) => {
          if (left[query.orderBy] === right[query.orderBy]) return 0;
          return left[query.orderBy] > right[query.orderBy] ? direction : -direction;
        });
      }

      const offset = Number.isInteger(query.offset) && query.offset > 0 ? query.offset : 0;
      const limit = Number.isInteger(query.limit) && query.limit >= 0 ? query.limit : results.length;
      return clone(results.slice(offset, offset + limit));
    }

    update(collectionName, id, patch, context) {
      validateCollectionName(collectionName);
      validateRecord(patch);
      const collection = this.getCollection(collectionName);
      const current = collection.records.get(id);

      if (!current) {
        throw new DatabaseError("RECORD_NOT_FOUND", "Enregistrement introuvable.", { collectionName, id });
      }

      if (Object.prototype.hasOwnProperty.call(patch, collection.idField) &&
          patch[collection.idField] !== id) {
        throw new DatabaseError("IDENTIFIER_IMMUTABLE", "L'identifiant d'un enregistrement ne peut pas être modifié.");
      }

      return this.put(collectionName, Object.assign({}, current, patch, {
        [collection.idField]: id
      }), context);
    }

    delete(collectionName, id, context) {
      validateCollectionName(collectionName);
      this.assertAccess(collectionName, "delete", context);
      const collection = this.getCollection(collectionName);
      const deleted = collection.records.get(id);

      if (!deleted) {
        throw new DatabaseError("RECORD_NOT_FOUND", "Enregistrement introuvable.", { collectionName, id });
      }

      const history = collection.versions.get(id) || [];
      history.push({
        version: history.length + 1,
        record: clone(deleted),
        timestamp: new Date().toISOString(),
        deleted: true
      });
      collection.versions.set(id, history);
      collection.records.delete(id);
      this.updateIndex(collection, deleted, id, false);
      this.recordAudit(collection, "delete", id, context);
      return clone(deleted);
    }

    getHistory(collectionName, id, context) {
      validateCollectionName(collectionName);
      this.assertAccess(collectionName, "read", context);
      return clone(this.getCollection(collectionName).versions.get(id) || []);
    }

    getAuditLog(collectionName, context) {
      validateCollectionName(collectionName);
      this.assertAccess(collectionName, "audit", context);
      return clone(this.getCollection(collectionName).audit);
    }

    transaction(collectionName, callback, context) {
      validateCollectionName(collectionName);

      if (typeof callback !== "function") {
        throw new DatabaseError("INVALID_TRANSACTION", "La transaction doit être une fonction synchrone.");
      }

      const original = this.getCollection(collectionName);
      const staged = cloneCollection(original);
      const transactionAdapter = Object.create(this);
      transactionAdapter.collections = new Map([[collectionName, staged]]);
      const transaction = Object.freeze({
        put: record => transactionAdapter.put(collectionName, record, context),
        get: id => transactionAdapter.get(collectionName, id, context),
        list: options => transactionAdapter.list(collectionName, options, context),
        update: (id, patch) => transactionAdapter.update(collectionName, id, patch, context),
        delete: id => transactionAdapter.delete(collectionName, id, context)
      });
      const result = callback(transaction);

      if (result && typeof result.then === "function") {
        throw new DatabaseError(
          "ASYNC_TRANSACTION_NOT_SUPPORTED",
          "Les transactions mémoire doivent être synchrones pour garantir leur atomicité."
        );
      }

      this.collections.set(collectionName, staged);
      return clone(result);
    }

    backup() {
      const collections = {};
      this.collections.forEach((collection, name) => {
        collections[name] = {
          idField: collection.idField,
          indexes: Array.from(collection.indexes),
          records: Array.from(collection.records.entries()),
          versions: Array.from(collection.versions.entries()),
          audit: collection.audit
        };
      });

      return clone({
        format: "maison-univers-database",
        version: 1,
        createdAt: new Date().toISOString(),
        collections
      });
    }

    restore(backup, options) {
      if (!backup || backup.format !== "maison-univers-database" || backup.version !== 1 ||
          !backup.collections || typeof backup.collections !== "object" ||
          Array.isArray(backup.collections)) {
        throw new DatabaseError("INVALID_BACKUP", "Format ou contenu de sauvegarde non reconnu.");
      }

      const settings = options || {};
      const restored = new Map();

      Object.entries(backup.collections).forEach(([name, definition]) => {
        validateCollectionName(name);
        if (!definition || !Array.isArray(definition.records) || !Array.isArray(definition.versions)) {
          throw new DatabaseError("INVALID_BACKUP", "Une collection de la sauvegarde est invalide.", {
            collection: name
          });
        }

        const indexes = new Set(definition.indexes || []);
        const collection = {
          idField: definition.idField || "id",
          indexes,
          records: new Map(),
          versions: new Map(definition.versions.map(([id, entries]) => [id, clone(entries)])),
          audit: clone(definition.audit || []),
          indexData: new Map()
        };
        indexes.forEach(field => collection.indexData.set(field, new Map()));

        definition.records.forEach(([id, record]) => {
          validateRecord(record);
          if (collection.records.has(id) || record[collection.idField] !== id) {
            throw new DatabaseError("INVALID_BACKUP", "Identifiants dupliqués ou incohérents dans la sauvegarde.", {
              collection: name,
              id
            });
          }
          collection.records.set(id, clone(record));
          this.updateIndex(collection, record, id, true);
        });
        restored.set(name, collection);
      });

      if (settings.replaceExisting === true) {
        this.collections = restored;
        return { restoredCollections: restored.size, mode: "replace" };
      }

      let importedRecords = 0;
      restored.forEach((incoming, name) => {
        let current = this.collections.get(name);
        if (!current) {
          current = {
            idField: incoming.idField,
            indexes: new Set(incoming.indexes),
            records: new Map(),
            versions: new Map(),
            audit: [],
            indexData: new Map()
          };
          current.indexes.forEach(field => current.indexData.set(field, new Map()));
          this.collections.set(name, current);
        }

        if (current.idField !== incoming.idField) {
          throw new DatabaseError("BACKUP_CONFLICT", "Le champ identifiant diffère pour une collection.", {
            collection: name
          });
        }

        incoming.records.forEach((record, id) => {
          if (!current.records.has(id)) {
            current.records.set(id, clone(record));
            current.versions.set(id, clone(incoming.versions.get(id) || []));
            this.updateIndex(current, record, id, true);
            importedRecords += 1;
          }
        });
      });

      return { restoredCollections: restored.size, importedRecords, mode: "merge" };
    }
  }

  const SUPABASE_COMPATIBLE_TABLES = Object.freeze([
    "profiles",
    "conversations",
    "messages",
    "posts",
    "comments",
    "likes",
    "notifications",
    "calls",
    "call_signals",
    "creations",
    "generated_images",
    "generated_videos",
    "demandes_services",
    "historique_recherches",
    "historique_services",
    "sources_connaissance",
    "fragments_connaissance",
    "informations_publiques",
    "resultats_intelligence",
    "tests_intelligence",
    "usages",
    "plans",
    "paiements",
    "statistiques_intelligence"
  ]);

  class SupabaseAdapter {
    constructor(options) {
      const settings = options || {};
      if (!settings.client || typeof settings.client.from !== "function") {
        throw new DatabaseError("SUPABASE_CLIENT_REQUIRED", "Un client Supabase injecté est requis.");
      }

      this.client = settings.client;
      this.allowMutations = settings.allowMutations === true;
      this.allowedTables = new Set(settings.allowedTables || SUPABASE_COMPATIBLE_TABLES);
      this.keyFields = Object.assign({}, settings.keyFields || {});
    }

    assertTable(table) {
      if (!this.allowedTables.has(table)) {
        throw new DatabaseError("TABLE_NOT_ALLOWED", "La table n'est pas autorisée par cet adaptateur.", {
          table
        });
      }
    }

    assertMutation() {
      if (!this.allowMutations) {
        throw new DatabaseError(
          "MUTATIONS_DISABLED",
          "Les mutations Supabase sont désactivées. Activez-les explicitement après validation du schéma et de RLS."
        );
      }
    }

    keyField(table) {
      const field = this.keyFields[table];
      if (typeof field !== "string" || field.trim() === "") {
        throw new DatabaseError(
          "KEY_FIELD_REQUIRED",
          "Le champ identifiant doit être configuré après inspection du schéma.",
          { table }
        );
      }
      return field;
    }

    async get(table, id) {
      this.assertTable(table);
      const field = this.keyField(table);
      const result = await this.client.from(table).select("*").eq(field, id).maybeSingle();
      if (result.error) {
        throw new DatabaseError("SUPABASE_ERROR", result.error.message, { table, operation: "get" });
      }
      return result.data || null;
    }

    async list(table, options) {
      this.assertTable(table);
      const settings = options || {};
      let query = this.client.from(table).select("*");

      if (settings.where) {
        Object.entries(settings.where).forEach(([field, expected]) => {
          if (!expected || typeof expected !== "object" || Array.isArray(expected)) {
            query = query.eq(field, expected);
          } else if (Object.keys(expected).length === 1 && "$eq" in expected) {
            query = query.eq(field, expected.$eq);
          } else {
            throw new DatabaseError(
              "QUERY_NOT_SUPPORTED",
              "L'adaptateur Supabase ne traduit pas cet opérateur sans schéma explicite.",
              { table, field }
            );
          }
        });
      }

      if (settings.orderBy) {
        query = query.order(settings.orderBy, { ascending: settings.direction !== "desc" });
      }

      if (Number.isInteger(settings.offset) && settings.offset >= 0 &&
          Number.isInteger(settings.limit) && settings.limit >= 0 && typeof query.range === "function") {
        query = query.range(settings.offset, settings.offset + settings.limit - 1);
      }

      const result = await query;
      if (result.error) {
        throw new DatabaseError("SUPABASE_ERROR", result.error.message, { table, operation: "list" });
      }
      let rows = result.data || [];

      if (settings.search) {
        rows = rows.filter(row => matchesSearch(row, settings.search));
      }
      if (Number.isInteger(settings.offset) && settings.offset > 0 &&
          !(Number.isInteger(settings.limit) && typeof query.range === "function")) {
        rows = rows.slice(settings.offset);
      }
      if (Number.isInteger(settings.limit) && settings.limit >= 0 &&
          !(Number.isInteger(settings.offset) && typeof query.range === "function")) {
        rows = rows.slice(0, settings.limit);
      }
      return rows;
    }

    async put(table, record) {
      this.assertTable(table);
      this.assertMutation();
      validateRecord(record);
      this.keyField(table);
      const result = await this.client.from(table).upsert(record).select("*");
      if (result.error) {
        throw new DatabaseError("SUPABASE_ERROR", result.error.message, { table, operation: "put" });
      }
      return result.data || [];
    }

    async update(table, id, patch) {
      this.assertTable(table);
      this.assertMutation();
      validateRecord(patch);
      const field = this.keyField(table);
      const result = await this.client.from(table).update(patch).eq(field, id).select("*");
      if (result.error) {
        throw new DatabaseError("SUPABASE_ERROR", result.error.message, { table, operation: "update" });
      }
      return result.data || [];
    }

    async delete(table, id) {
      this.assertTable(table);
      this.assertMutation();
      const field = this.keyField(table);
      const result = await this.client.from(table).delete().eq(field, id).select("*");
      if (result.error) {
        throw new DatabaseError("SUPABASE_ERROR", result.error.message, { table, operation: "delete" });
      }
      return result.data || [];
    }

    async transaction() {
      throw new DatabaseError(
        "TRANSACTION_NOT_SUPPORTED",
        "Les transactions Supabase atomiques exigent une fonction serveur conçue et auditée pour le schéma réel."
      );
    }

    async backup() {
      throw new DatabaseError(
        "BACKUP_NOT_SUPPORTED",
        "Une sauvegarde Supabase exige une procédure d'administration vérifiée, non cet adaptateur client."
      );
    }

    async restore() {
      throw new DatabaseError(
        "RESTORE_NOT_SUPPORTED",
        "La restauration Supabase exige une procédure autorisée et vérifiée hors de cet adaptateur."
      );
    }
  }

  const SAFE_MIGRATION_ACTIONS = new Set([
    "create_table",
    "add_nullable_column",
    "create_index",
    "add_rls_policy"
  ]);

  class MigrationRegistry {
    constructor() {
      this.migrations = new Map();
    }

    register(migration) {
      if (!migration || typeof migration !== "object" ||
          typeof migration.name !== "string" || migration.name.trim() === "" ||
          !Array.isArray(migration.operations)) {
        throw new DatabaseError(
          "INVALID_MIGRATION",
          "Une migration doit avoir un nom et une liste d'opérations."
        );
      }

      const unsafe = migration.operations.filter(operation =>
        !operation || !SAFE_MIGRATION_ACTIONS.has(operation.action)
      );
      if (unsafe.length) {
        throw new DatabaseError(
          "UNSAFE_MIGRATION",
          "Seules les opérations additives de liste blanche sont acceptées.",
          { migration: migration.name, actions: unsafe.map(operation => operation && operation.action) }
        );
      }

      if (this.migrations.has(migration.name)) {
        throw new DatabaseError("MIGRATION_EXISTS", "Cette migration est déjà enregistrée.", {
          name: migration.name
        });
      }

      this.migrations.set(migration.name, clone(migration));
      return { name: migration.name, operations: migration.operations.length };
    }

    plan(name) {
      const migration = this.migrations.get(name);
      if (!migration) {
        throw new DatabaseError("MIGRATION_NOT_FOUND", "Migration introuvable.", { name });
      }
      return clone(migration);
    }

    list() {
      return Array.from(this.migrations.keys());
    }

    async apply() {
      throw new DatabaseError(
        "MIGRATION_EXECUTION_DISABLED",
        "Les migrations ne sont pas exécutées automatiquement ; schéma, sauvegarde, RLS et retour arrière doivent être validés."
      );
    }
  }

  class DatabaseService {
    constructor(adapter) {
      if (!adapter) {
        throw new DatabaseError("ADAPTER_REQUIRED", "Un adaptateur de stockage est requis.");
      }
      this.adapter = adapter;
      this.migrations = new MigrationRegistry();
    }

    createCollection(name, options) {
      if (typeof this.adapter.createCollection !== "function") {
        throw new DatabaseError("OPERATION_NOT_SUPPORTED", "Cet adaptateur ne crée pas de collections locales.");
      }
      return this.adapter.createCollection(name, options);
    }

    put(collection, record, context) {
      return this.adapter.put(collection, record, context);
    }

    get(collection, id, context) {
      return this.adapter.get(collection, id, context);
    }

    list(collection, options, context) {
      return this.adapter.list(collection, options, context);
    }

    update(collection, id, patch, context) {
      return this.adapter.update(collection, id, patch, context);
    }

    delete(collection, id, context) {
      return this.adapter.delete(collection, id, context);
    }

    getHistory(collection, id, context) {
      if (typeof this.adapter.getHistory !== "function") {
        throw new DatabaseError("OPERATION_NOT_SUPPORTED", "Cet adaptateur ne conserve pas l'historique.");
      }
      return this.adapter.getHistory(collection, id, context);
    }

    getAuditLog(collection, context) {
      if (typeof this.adapter.getAuditLog !== "function") {
        throw new DatabaseError("OPERATION_NOT_SUPPORTED", "Cet adaptateur ne conserve pas de journal local.");
      }
      return this.adapter.getAuditLog(collection, context);
    }

    transaction(collection, callback, context) {
      return this.adapter.transaction(collection, callback, context);
    }

    backup(destination, context) {
      return this.adapter.backup(destination, context);
    }

    restore(backup, options, context) {
      return this.adapter.restore(backup, options, context);
    }

    applyMigration(migration, context) {
      if (typeof this.adapter.applyMigration !== "function") {
        throw new DatabaseError("OPERATION_NOT_SUPPORTED", "Cet adaptateur ne prend pas en charge les migrations locales.");
      }
      return this.adapter.applyMigration(migration, context);
    }

    rollbackMigration(name, context) {
      if (typeof this.adapter.rollbackMigration !== "function") {
        throw new DatabaseError("OPERATION_NOT_SUPPORTED", "Cet adaptateur ne prend pas en charge le rollback local.");
      }
      return this.adapter.rollbackMigration(name, context);
    }

    listMigrations() {
      if (typeof this.adapter.listMigrations !== "function") {
        throw new DatabaseError("OPERATION_NOT_SUPPORTED", "Cet adaptateur ne conserve pas de migrations appliquées.");
      }
      return this.adapter.listMigrations();
    }
  }

  function createDiskAdapter(options) {
    if (typeof require !== "function") {
      throw new DatabaseError(
        "DISK_ADAPTER_NODE_ONLY",
        "Le stockage SQLite sur disque exige un runtime Node.js."
      );
    }
    return new (require("./disk-adapter.js").DiskAdapter)(options);
  }

  function createDatabaseModule(options) {
    const settings = options || {};
    const adapter = settings.adapter || new MemoryAdapter(settings.memory);
    const closeAdapterOnStop = settings.closeAdapterOnStop === true;
    const service = new DatabaseService(adapter);

    return Object.freeze({
      id: "database",
      requires: [],
      start(context) {
        context.registerService("database", service);
        context.events.emit("database:ready", {
          adapter: settings.adapterName || (adapter.persistent ? "sqlite" : "memory"),
          persistent: adapter.persistent === true
        });
      },
      stop(context) {
        try {
          if (closeAdapterOnStop && typeof adapter.close === "function") adapter.close();
        } finally {
          context.unregisterService("database");
        }
      }
    });
  }

  return Object.freeze({
    version: "0.3.0",
    DatabaseError,
    MemoryAdapter,
    SupabaseAdapter,
    MigrationRegistry,
    DatabaseService,
    createDiskAdapter,
    SUPABASE_COMPATIBLE_TABLES,
    createDatabaseModule
  });
});
