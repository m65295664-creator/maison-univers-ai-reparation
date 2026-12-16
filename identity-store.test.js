"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createDiskAdapter } = require("../database/index.js");
const { IdentityStore, IdentityStoreError } = require("../security/identity-store.js");

function createTempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "maison-identity-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function createAccount(store, id, email) {
  return store.createAccount({
    id,
    email,
    passwordHash: "$argon2id$test-only-placeholder",
    passwordAlgorithm: "argon2id",
    passwordParams: { testFixture: true },
    now: "2026-01-01T00:00:00.000Z"
  });
}

test("crée une base dédiée vide avec toutes les tables et migrations versionnées", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "identity.sqlite");
  const store = new IdentityStore({ filePath });
  const schema = store.getSchemaInfo();
  assert.equal(fs.existsSync(filePath), true);
  assert.equal(schema.version, 1);
  assert.equal(schema.migrations.length, 1);
  assert.equal(schema.migrations[0].name, "identity_initial_schema");

  const tables = store.db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all().map(row => row.name);
  assert.deepEqual(tables, [
    "account_roles",
    "accounts",
    "identity_migrations",
    "identity_profiles",
    "permissions",
    "role_permissions",
    "roles",
    "security_events",
    "sessions",
    "verification_tokens"
  ]);
  assert.equal(store.db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.ok(store.db.prepare("PRAGMA foreign_key_check").all().length === 0);
  store.close();
});

test("refuse un fichier SQLite non vide appartenant à une autre base", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "unrelated.sqlite");
  const unrelated = new DatabaseSync(filePath);
  unrelated.exec("CREATE TABLE unrelated (id TEXT PRIMARY KEY)");
  unrelated.close();
  assert.throws(
    () => new IdentityStore({ filePath }),
    error => error instanceof IdentityStoreError && error.code === "DATABASE_FILE_NOT_EMPTY"
  );
  const verify = new DatabaseSync(filePath, { readOnly: true });
  assert.deepEqual(verify.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all(), [
    { name: "unrelated" }
  ]);
  verify.close();
});

test("refuse un chemin de stockage situé dans le dépôt", () => {
  assert.throws(
    () => new IdentityStore({ filePath: path.join(__dirname, "..", "identity.sqlite") }),
    error => error.code === "DATABASE_PATH_IN_REPOSITORY"
  );
});

test("normalise les e-mails et refuse les doublons normalisés", t => {
  const directory = createTempDirectory(t);
  const store = new IdentityStore({ filePath: path.join(directory, "identity.sqlite") });
  createAccount(store, "account-1", " User@Example.test ");
  assert.throws(() => createAccount(store, "account-2", "user@example.test"), error =>
    error.code === "ERR_SQLITE_ERROR"
  );
  assert.equal(
    store.db.prepare("SELECT email_normalized FROM accounts").get().email_normalized,
    "user@example.test"
  );
  store.close();
});

test("applique les clés étrangères, refuse les rôles absents et protège l'historique d'attribution", t => {
  const directory = createTempDirectory(t);
  const store = new IdentityStore({ filePath: path.join(directory, "identity.sqlite") });
  createAccount(store, "account-1", "user@example.test");
  createAccount(store, "admin-1", "owner@example.test");

  assert.throws(() => store.assignRole({
    accountId: "account-1",
    role: "nonexistent"
  }), error => error.code === "ROLE_NOT_FOUND");
  assert.throws(() => store.assignRole({
    accountId: "missing-account",
    role: "member"
  }), error => error.code === "ERR_SQLITE_ERROR");
  assert.throws(() => store.assignRole({
    accountId: "account-1",
    role: "member",
    grantedBy: "missing-grantor"
  }), error => error.code === "ERR_SQLITE_ERROR");

  const first = store.assignRole({
    accountId: "account-1",
    role: "member",
    grantedBy: "admin-1",
    now: "2026-01-01T00:00:00.000Z"
  });
  assert.equal(first.revokedAt, null);
  assert.throws(() => store.assignRole({
    accountId: "account-1",
    role: "member",
    grantedBy: "admin-1",
    now: "2026-01-02T00:00:00.000Z"
  }), error => error.code === "ERR_SQLITE_ERROR");

  store.revokeRole({
    accountId: "account-1",
    role: "member",
    revokedBy: "admin-1",
    now: "2026-01-03T00:00:00.000Z"
  });
  const second = store.assignRole({
    accountId: "account-1",
    role: "member",
    grantedBy: "admin-1",
    now: "2026-01-04T00:00:00.000Z"
  });
  assert.notEqual(first.id, second.id);
  assert.equal(store.listRoleAssignments("account-1").length, 2);
  assert.equal(store.listRoleAssignments("account-1")[0].revokedAt, "2026-01-03T00:00:00.000Z");
  assert.equal(store.listRoleAssignments("account-1")[1].revokedAt, null);

  assert.throws(() => store.db.prepare("DELETE FROM accounts WHERE id = ?").run("account-1"),
    error => error.code === "ERR_SQLITE_ERROR");
  assert.throws(() => store.db.prepare("DELETE FROM roles WHERE id = ?").run("member"),
    error => error.code === "ERR_SQLITE_ERROR");
  store.close();
});

test("transactions annulent toutes les écritures au rollback et rejettent les callbacks async", t => {
  const directory = createTempDirectory(t);
  const store = new IdentityStore({ filePath: path.join(directory, "identity.sqlite") });

  assert.throws(() => store.transaction(transaction => {
    createAccount(transaction, "rolled-back", "rollback@example.test");
    transaction.assignRole({ accountId: "rolled-back", role: "member" });
    throw new Error("force rollback");
  }), /force rollback/);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM accounts").get().count, 0);

  assert.throws(() => store.transaction(async () => {}),
    error => error.code === "ASYNC_TRANSACTION_NOT_SUPPORTED");
  assert.equal(store.db.isTransaction, false);
  store.close();
});

test("les migrations versionnées ne se dupliquent pas à la réouverture", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "identity.sqlite");
  let store = new IdentityStore({ filePath });
  assert.equal(store.getSchemaInfo().migrations.length, 1);
  store.close();

  store = new IdentityStore({ filePath });
  assert.equal(store.getSchemaInfo().version, 1);
  assert.equal(store.getSchemaInfo().migrations.length, 1);
  store.close();
});

test("réouvre les données après fermeture et refuse les opérations après close", t => {
  const directory = createTempDirectory(t);
  const filePath = path.join(directory, "identity.sqlite");
  let store = new IdentityStore({ filePath });
  createAccount(store, "persisted", "persisted@example.test");
  store.close();
  assert.throws(() => store.createAccount({
    email: "closed@example.test",
    passwordHash: "placeholder",
    passwordAlgorithm: "test"
  }), error => error.code === "DATABASE_CLOSED");

  store = new IdentityStore({ filePath });
  assert.equal(store.db.prepare("SELECT id FROM accounts").get().id, "persisted");
  store.close();
});

test("le stockage d'identité reste isolé de la base applicative générale", t => {
  const directory = createTempDirectory(t);
  const identityPath = path.join(directory, "identity.sqlite");
  const applicationPath = path.join(directory, "application.sqlite");
  const application = createDiskAdapter({ filePath: applicationPath });
  const { DatabaseService } = require("../database/index.js");
  const appService = new DatabaseService(application);
  const owner = { actor: { id: "local-test", roles: ["owner"] } };
  appService.createCollection("application_records");
  appService.put("application_records", { id: "existing", value: "untouched" }, owner);

  const identity = new IdentityStore({ filePath: identityPath });
  createAccount(identity, "identity-user", "identity@example.test");
  assert.notEqual(identity.filePath, application.filePath);
  assert.equal(identity.db.prepare("PRAGMA application_id").get().application_id,
    0x4d554944);
  assert.equal(application.db.prepare("PRAGMA application_id").get().application_id,
    1296127044);
  assert.equal(appService.get("application_records", "existing", owner).value, "untouched");
  assert.throws(() => appService.get("accounts", "identity-user", owner), error =>
    error.code === "COLLECTION_NOT_FOUND");
  assert.throws(() => identity.db.prepare("SELECT * FROM _records").all(),
    error => error.code === "ERR_SQLITE_ERROR");

  identity.close();
  application.close();
});