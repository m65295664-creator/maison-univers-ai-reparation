"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DatabaseError,
  MemoryAdapter,
  SupabaseAdapter,
  MigrationRegistry,
  DatabaseService,
  createDatabaseModule
} = require("../database/index.js");
const { createKernel } = require("../core/kernel.js");

const owner = { actor: { id: "operator-1", roles: ["owner"] } };

test("gère les collections, identifiants, index, recherche, versions et journaux", () => {
  const database = new DatabaseService(new MemoryAdapter());
  database.createCollection("profiles", { indexes: ["country"] });

  const created = database.put("profiles", { first_name: "Awa", country: "ML" }, owner);
  assert.ok(created.id);
  database.update("profiles", created.id, { first_name: "Mariam" }, owner);

  const results = database.list("profiles", {
    where: { country: "ML" },
    search: "mariam"
  }, owner);
  assert.equal(results.length, 1);
  assert.equal(database.get("profiles", created.id, owner).first_name, "Mariam");
  assert.deepEqual(
    database.getHistory("profiles", created.id, owner).map(entry => entry.version),
    [1, 2]
  );
  assert.deepEqual(
    database.getAuditLog("profiles", owner).map(entry => entry.operation),
    ["create", "update"]
  );
});

test("rejette les entrées invalides, les collections inconnues et les accès sans rôle autorisé", () => {
  const database = new DatabaseService(new MemoryAdapter({ allowedRoles: ["admin"] }));
  assert.throws(() => database.createCollection("bad-name"), error => error.code === "INVALID_COLLECTION");
  const admin = { actor: { id: "admin-1", roles: ["admin"] } };
  assert.throws(() => database.put("missing", { id: "1" }, admin), error =>
    error.code === "COLLECTION_NOT_FOUND"
  );

  database.createCollection("posts");
  assert.throws(
    () => database.put("posts", { id: "p1" }, { actor: { id: "user-1", roles: ["reader"] } }),
    error => error.code === "ACCESS_DENIED"
  );
  assert.throws(() => database.list("posts"), error => error.code === "ACCESS_DENIED");
});

test("les transactions synchrones valident ou annulent tout leur lot", () => {
  const database = new DatabaseService(new MemoryAdapter());
  database.createCollection("messages");
  database.put("messages", { id: "existing", body: "Avant" }, owner);

  assert.throws(() => database.transaction("messages", transaction => {
    transaction.put({ id: "temporary", body: "Non validé" });
    throw new Error("échec simulé");
  }, owner), /échec simulé/);
  assert.equal(database.get("messages", "temporary", owner), null);

  const result = database.transaction("messages", transaction => {
    transaction.put({ id: "committed", body: "Validé" });
    transaction.update("existing", { body: "Après" });
    return "commit";
  }, owner);
  assert.equal(result, "commit");
  assert.equal(database.get("messages", "committed", owner).body, "Validé");
  assert.equal(database.get("messages", "existing", owner).body, "Après");
});

test("refuse les transactions asynchrones pour préserver l'atomicité", () => {
  const adapter = new MemoryAdapter();
  adapter.createCollection("records");
  assert.throws(
    () => adapter.transaction("records", async transaction => {
      transaction.put({ id: "not-committed" }, owner);
    }, owner),
    error => error.code === "ASYNC_TRANSACTION_NOT_SUPPORTED"
  );
  assert.equal(adapter.get("records", "not-committed", owner), null);
});

test("sauvegarde et restaure sans écraser les données existantes par défaut", () => {
  const database = new DatabaseService(new MemoryAdapter());
  database.createCollection("notes", { indexes: ["category"] });
  database.put("notes", { id: "n1", category: "local", text: "Sauvegardé" }, owner);
  const backup = database.backup();
  database.put("notes", { id: "n2", category: "local", text: "Nouveau" }, owner);

  const merge = database.restore(backup);
  assert.equal(merge.mode, "merge");
  assert.equal(database.list("notes", {}, owner).length, 2);
  assert.equal(database.get("notes", "n2", owner).text, "Nouveau");

  const replace = database.restore(backup, { replaceExisting: true });
  assert.equal(replace.mode, "replace");
  assert.equal(database.list("notes", {}, owner).length, 1);
  assert.equal(database.get("notes", "n1", owner).text, "Sauvegardé");
  assert.throws(() => database.restore({ format: "unknown" }), error =>
    error.code === "INVALID_BACKUP"
  );
});

test("Supabase utilise une liste de tables contrôlée, des champs-clés explicites et aucune mutation par défaut", async () => {
  let called = false;
  const client = {
    from(table) {
      called = true;
      const query = {
        select() { return query; },
        eq() { return query; },
        maybeSingle() { return Promise.resolve({ data: { id: "p1", table }, error: null }); },
        then(resolve) {
          return Promise.resolve({ data: [{ id: "p1", table }], error: null }).then(resolve);
        }
      };
      return query;
    }
  };
  const adapter = new SupabaseAdapter({ client });

  assert.throws(() => adapter.assertTable("unlisted_table"), error => error.code === "TABLE_NOT_ALLOWED");
  await assert.rejects(adapter.put("profiles", { id: "p1" }), error =>
    error.code === "MUTATIONS_DISABLED"
  );
  assert.equal(called, false);
  await assert.rejects(adapter.get("profiles", "p1"), error => error.code === "KEY_FIELD_REQUIRED");

  const configured = new SupabaseAdapter({ client, keyFields: { profiles: "id" } });
  assert.equal((await configured.get("profiles", "p1")).table, "profiles");
  assert.equal((await configured.list("profiles")).length, 1);
  await assert.rejects(configured.transaction(), error =>
    error.code === "TRANSACTION_NOT_SUPPORTED"
  );
  await assert.rejects(configured.backup(), error => error.code === "BACKUP_NOT_SUPPORTED");
});

test("enregistre uniquement des migrations additives sans exécution automatique", async () => {
  const registry = new MigrationRegistry();
  ["drop_table", "truncate", "disable_rls", "delete_all", "unknown"].forEach(action => {
    assert.throws(() => registry.register({ name: action, operations: [{ action }] }), error =>
      error.code === "UNSAFE_MIGRATION"
    );
  });

  registry.register({
    name: "add_optional_field",
    operations: [{ action: "add_nullable_column", table: "profiles", column: "avatar_url" }]
  });
  assert.equal(registry.plan("add_optional_field").operations.length, 1);
  await assert.rejects(registry.apply(), error => error.code === "MIGRATION_EXECUTION_DISABLED");
});

test("intègre le service à un module dépendant du noyau et le retire à l'arrêt", async () => {
  const kernel = createKernel();
  const databaseModule = createDatabaseModule();
  const databaseObserver = {
    id: "database-consumer",
    requires: ["database"],
    start(context) {
      const database = context.getService("database");
      assert.ok(database);
      database.createCollection("conversations");
      database.put("conversations", { id: "c1", title: "Test" }, owner);
    }
  };

  kernel.register(databaseObserver);
  kernel.register(databaseModule);
  await kernel.start();
  assert.equal(kernel.getStatus().modules.database, "running");
  await kernel.stop();
});

test("préserve les types d'erreur du module", () => {
  assert.ok(new DatabaseError("TEST", "test") instanceof Error);
});
