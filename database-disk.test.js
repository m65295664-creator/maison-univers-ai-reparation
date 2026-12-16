"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { DatabaseError, DatabaseService, createDiskAdapter } = require("../database/index.js");
const { createDatabaseModule } = require("../database/index.js");
const { createKernel } = require("../core/kernel.js");

const owner = { actor: { id: "local-owner", roles: ["owner"] } };
const reader = { actor: { id: "regular-user", roles: ["reader"] } };

function createTempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "maison-univers-db-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("les enregistrements, versions, index et journaux survivent à la fermeture et au redémarrage", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "app.sqlite");
  let adapter = createDiskAdapter({ filePath });
  const database = new DatabaseService(adapter);
  database.createCollection("profiles", { indexes: ["country"] });
  const created = database.put("profiles", { id: "p1", name: "Awa", country: "ML" }, owner);
  database.update("profiles", created.id, { name: "Mariam" }, owner);
  adapter.close();

  adapter = createDiskAdapter({ filePath });
  const reopened = new DatabaseService(adapter);
  assert.equal(reopened.get("profiles", "p1", owner).name, "Mariam");
  assert.deepEqual(
    reopened.list("profiles", { where: { country: "ML" } }, owner).map(record => record.id),
    ["p1"]
  );
  assert.deepEqual(
    reopened.getHistory("profiles", "p1", owner).map(entry => entry.version),
    [1, 2]
  );
  assert.deepEqual(
    reopened.getAuditLog("profiles", owner).map(entry => entry.operation),
    ["create", "update"]
  );
  adapter.close();
});

test("les index de champs sont utilisés par les recherches SQLite", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "indexed.sqlite");
  const adapter = createDiskAdapter({ filePath });
  const database = new DatabaseService(adapter);
  database.createCollection("profiles", { indexes: ["country"] });
  database.put("profiles", { id: "p1", country: "ML" }, owner);

  const inspection = new DatabaseSync(filePath, { readOnly: true });
  const plan = inspection.prepare(
    "EXPLAIN QUERY PLAN SELECT record_json FROM _records WHERE collection_name = ? " +
    "AND json_extract(record_json, '$.country') = ?"
  ).all("profiles", "ML");
  assert.ok(plan.some(row => row.detail.includes("idx_8_profiles_country")));
  assert.deepEqual(database.list("profiles", { where: { country: "ML" } }, owner).map(record => record.id), ["p1"]);
  inspection.close();
  adapter.close();
});

test("le module ferme l'adaptateur disque à l'arrêt quand il en a explicitement la responsabilité", async t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "lifecycle.sqlite");
  const adapter = createDiskAdapter({ filePath });
  const database = new DatabaseService(adapter);
  database.createCollection("notes");
  database.put("notes", { id: "n1", text: "persisted" }, owner);

  const kernel = createKernel();
  kernel.register(createDatabaseModule({ adapter, closeAdapterOnStop: true }));
  await kernel.start();
  await kernel.stop();
  assert.throws(
    () => database.get("notes", "n1", owner),
    error => error.code === "DATABASE_CLOSED"
  );

  const reopened = new DatabaseService(createDiskAdapter({ filePath }));
  assert.equal(reopened.get("notes", "n1", owner).text, "persisted");
  reopened.adapter.close();
});

test("transactions disque valident atomiquement et annulent les enregistrements et journaux en cas d'erreur", t => {
  const directory = createTempDirectory(t);
  const adapter = createDiskAdapter({ filePath: path.join(directory, "tx.sqlite") });
  const database = new DatabaseService(adapter);
  database.createCollection("messages");
  database.put("messages", { id: "m1", body: "before" }, owner);

  assert.throws(() => database.transaction("messages", transaction => {
    transaction.put({ id: "m2", body: "rolled back" });
    transaction.update("m1", { body: "also rolled back" });
    throw new Error("force rollback");
  }, owner), /force rollback/);
  assert.equal(database.get("messages", "m2", owner), null);
  assert.equal(database.get("messages", "m1", owner).body, "before");
  assert.equal(database.getAuditLog("messages", owner).length, 1);
  assert.equal(database.getHistory("messages", "m1", owner).length, 1);

  database.transaction("messages", transaction => {
    transaction.put({ id: "m3", body: "committed" });
  }, owner);
  assert.equal(database.get("messages", "m3", owner).body, "committed");
  adapter.close();
});

test("supprime un enregistrement uniquement avec un rôle autorisé et conserve son historique", t => {
  const directory = createTempDirectory(t);
  const adapter = createDiskAdapter({ filePath: path.join(directory, "delete.sqlite") });
  const database = new DatabaseService(adapter);
  database.createCollection("records");
  database.put("records", { id: "r1", value: "kept in history" }, owner);

  assert.throws(
    () => database.delete("records", "r1", reader),
    error => error.code === "ACCESS_DENIED"
  );
  assert.equal(database.get("records", "r1", owner).value, "kept in history");

  const deleted = database.delete("records", "r1", owner);
  assert.equal(deleted.id, "r1");
  assert.equal(database.get("records", "r1", owner), null);
  assert.equal(database.getHistory("records", "r1", owner).at(-1).deleted, true);
  assert.deepEqual(
    database.getAuditLog("records", owner).map(entry => entry.operation),
    ["create", "delete"]
  );
  adapter.close();
});

test("les opérations persistantes refusent les rôles absents ou non autorisés", async t => {
  const directory = createTempDirectory(t);
  const adapter = createDiskAdapter({
    filePath: path.join(directory, "auth.sqlite"),
    allowedRoles: ["admin", "owner"]
  });
  const database = new DatabaseService(adapter);
  database.createCollection("private_data");

  assert.throws(
    () => database.put("private_data", { id: "x" }, reader),
    error => error.code === "ACCESS_DENIED"
  );
  assert.throws(
    () => database.get("private_data", "x"),
    error => error.code === "ACCESS_DENIED"
  );
  await assert.rejects(
    database.backup(path.join(directory, "unauthorized.sqlite"), reader),
    error => error.code === "ACCESS_DENIED"
  );
  assert.throws(
    () => database.applyMigration({
      name: "unauthorized",
      up: [{ action: "create_collection", collection: "x" }],
      down: [{ action: "drop_collection", collection: "x" }]
    }, reader),
    error => error.code === "ACCESS_DENIED"
  );
  adapter.close();
});

test("crée et vérifie une sauvegarde SQLite puis la restaure sans écraser les données existantes", async t => {
  const directory = createTempDirectory(t);
  const sourcePath = path.join(directory, "source.sqlite");
  const backupPath = path.join(directory, "backups", "verified.sqlite");
  const source = createDiskAdapter({ filePath: sourcePath });
  const sourceDatabase = new DatabaseService(source);
  sourceDatabase.createCollection("notes", { indexes: ["category"] });
  sourceDatabase.put("notes", { id: "n1", category: "source", text: "backup value" }, owner);

  const backupInfo = await sourceDatabase.backup(backupPath, owner);
  assert.equal(backupInfo.verified, true);
  assert.ok(backupInfo.size > 0);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(backupPath).mode & 0o777, 0o600);
  }
  await assert.rejects(
    sourceDatabase.backup(backupPath, owner),
    error => error.code === "BACKUP_ALREADY_EXISTS"
  );

  sourceDatabase.put("notes", { id: "n2", category: "source", text: "also backed up" }, owner);
  const laterBackup = path.join(directory, "later.sqlite");
  await sourceDatabase.backup(laterBackup, owner);
  source.close();

  const target = createDiskAdapter({ filePath: path.join(directory, "target.sqlite") });
  const targetDatabase = new DatabaseService(target);
  targetDatabase.createCollection("notes");
  targetDatabase.put("notes", { id: "n1", category: "target", text: "keep me on merge" }, owner);
  targetDatabase.put("notes", { id: "n3", category: "target", text: "local only" }, owner);

  const merged = await targetDatabase.restore(backupPath, {}, owner);
  assert.equal(merged.mode, "merge");
  assert.equal(targetDatabase.get("notes", "n1", owner).text, "keep me on merge");
  assert.equal(targetDatabase.get("notes", "n3", owner).text, "local only");
  assert.equal(targetDatabase.get("notes", "n2", owner), null);

  const secondMerge = await targetDatabase.restore(laterBackup, {}, owner);
  assert.equal(secondMerge.mode, "merge");
  assert.equal(targetDatabase.get("notes", "n1", owner).text, "keep me on merge");
  assert.equal(targetDatabase.get("notes", "n2", owner).text, "also backed up");
  assert.equal(targetDatabase.get("notes", "n3", owner).text, "local only");
  assert.equal(targetDatabase.getHistory("notes", "n1", owner).length, 1);
  await assert.rejects(
    targetDatabase.restore(laterBackup, { replaceExisting: true }, owner),
    error => error.code === "DESTRUCTIVE_RESTORE_DISABLED"
  );
  assert.equal(targetDatabase.get("notes", "n3", owner).text, "local only");
  target.close();
});

test("la restauration préserve les données et l'historique locaux en cas de conflit d'identifiant", async t => {
  const directory = createTempDirectory(t);
  const sourcePath = path.join(directory, "history-source.sqlite");
  const backupPath = path.join(directory, "history-backup.sqlite");
  const source = createDiskAdapter({ filePath: sourcePath });
  const sourceDatabase = new DatabaseService(source);
  sourceDatabase.createCollection("notes");
  sourceDatabase.put("notes", { id: "same", value: "source-v1" }, owner);
  sourceDatabase.update("notes", "same", { value: "source-v2" }, owner);
  await sourceDatabase.backup(backupPath, owner);
  source.close();

  const target = createDiskAdapter({ filePath: path.join(directory, "history-target.sqlite") });
  const targetDatabase = new DatabaseService(target);
  targetDatabase.createCollection("notes");
  targetDatabase.put("notes", { id: "same", value: "target-v1" }, owner);
  targetDatabase.update("notes", "same", { value: "target-v2" }, owner);
  const localHistory = targetDatabase.getHistory("notes", "same", owner);

  await targetDatabase.restore(backupPath, {}, owner);
  assert.equal(targetDatabase.get("notes", "same", owner).value, "target-v2");
  assert.deepEqual(targetDatabase.getHistory("notes", "same", owner), localHistory);
  target.close();
});

test("refuse un backup invalide sans modifier la base cible", async t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "target.sqlite");
  const invalidBackupPath = path.join(directory, "invalid.sqlite");
  fs.writeFileSync(invalidBackupPath, "not a SQLite database");
  const adapter = createDiskAdapter({ filePath });
  const database = new DatabaseService(adapter);
  database.createCollection("safe");
  database.put("safe", { id: "stable", value: 1 }, owner);

  await assert.rejects(
    database.restore(invalidBackupPath, {}, owner)
  );
  assert.equal(database.get("safe", "stable", owner).value, 1);
  adapter.close();
});

test("les migrations locales réversibles sont atomiques et protègent les collections qui contiennent des données", t => {
  const directory = createTempDirectory(t);
  const adapter = createDiskAdapter({ filePath: path.join(directory, "migrations.sqlite") });
  const database = new DatabaseService(adapter);
  const migrationContext = owner;

  const emptyMigration = {
    name: "add_empty_collection",
    up: [{ action: "create_collection", collection: "temporary" }],
    down: [{ action: "drop_collection", collection: "temporary" }]
  };
  assert.deepEqual(database.applyMigration(emptyMigration, migrationContext), {
    name: "add_empty_collection",
    state: "applied"
  });
  assert.equal(database.listMigrations().length, 1);
  assert.deepEqual(database.rollbackMigration("add_empty_collection", migrationContext), {
    name: "add_empty_collection",
    state: "rolled_back"
  });
  assert.throws(() => database.get("temporary", "x", owner), error =>
    error.code === "COLLECTION_NOT_FOUND"
  );

  const indexedMigration = {
    name: "add_category_index",
    up: [{ action: "create_index", collection: "existing", field: "category" }],
    down: [{ action: "drop_index", collection: "existing", field: "category" }]
  };
  database.createCollection("existing");
  database.put("existing", { id: "kept", category: "x" }, owner);
  database.applyMigration(indexedMigration, migrationContext);
  database.rollbackMigration("add_category_index", migrationContext);
  assert.equal(database.get("existing", "kept", owner).category, "x");

  const populatedMigration = {
    name: "add_populated_collection",
    up: [{ action: "create_collection", collection: "populated" }],
    down: [{ action: "drop_collection", collection: "populated" }]
  };
  database.applyMigration(populatedMigration, migrationContext);
  database.put("populated", { id: "preserve", value: "important" }, owner);
  assert.throws(
    () => database.rollbackMigration("add_populated_collection", migrationContext),
    error => error.code === "MIGRATION_ROLLBACK_BLOCKED"
  );
  assert.equal(database.get("populated", "preserve", owner).value, "important");
  assert.equal(database.listMigrations().some(item => item.name === "add_populated_collection"), true);
  adapter.close();
});

test("annule intégralement un rollback de migration qui échoue en cours d'exécution", t => {
  const directory = createTempDirectory(t);
  const adapter = createDiskAdapter({ filePath: path.join(directory, "migration-rollback.sqlite") });
  const database = new DatabaseService(adapter);
  database.createCollection("populated");
  database.put("populated", { id: "keep", category: "x" }, owner);

  const migration = {
    name: "atomic_rollback",
    up: [
      { action: "create_index", collection: "populated", field: "category" },
      { action: "create_collection", collection: "temporary" }
    ],
    down: [
      { action: "drop_index", collection: "populated", field: "category" },
      { action: "drop_collection", collection: "temporary" }
    ]
  };
  database.applyMigration(migration, owner);
  database.put("temporary", { id: "preserve", value: true }, owner);

  assert.throws(
    () => database.rollbackMigration("atomic_rollback", owner),
    error => error.code === "MIGRATION_ROLLBACK_BLOCKED"
  );
  assert.equal(database.get("populated", "keep", owner).category, "x");
  assert.equal(database.listMigrations().some(item => item.name === "atomic_rollback"), true);

  const plan = adapter.db.prepare(
    "EXPLAIN QUERY PLAN SELECT record_json FROM _records WHERE collection_name = ? " +
    "AND json_extract(record_json, '$.category') = ?"
  ).all("populated", "x");
  assert.ok(plan.some(row => row.detail.includes("idx_9_populated_category")));
  assert.equal(database.get("temporary", "preserve", owner).value, true);
  adapter.close();
});

test("ne s'approprie pas un fichier SQLite existant qui contient un autre schéma", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "unrelated.sqlite");
  const unrelated = new DatabaseSync(filePath);
  unrelated.exec("CREATE TABLE customer_data (id TEXT PRIMARY KEY)");
  unrelated.prepare("INSERT INTO customer_data (id) VALUES (?)").run("keep");
  unrelated.close();

  assert.throws(() => createDiskAdapter({ filePath }), error =>
    error.code === "DATABASE_FILE_NOT_EMPTY"
  );
  const verify = new DatabaseSync(filePath, { readOnly: true });
  assert.equal(verify.prepare("SELECT id FROM customer_data").get().id, "keep");
  verify.close();
});