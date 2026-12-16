"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const APPLICATION_ID = 0x4d554944;
const CURRENT_VERSION = 1;
const REPOSITORY_ROOT = path.resolve(__dirname, "..");

class IdentityStoreError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "IdentityStoreError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." &&
    !path.isAbsolute(relative));
}

function resolveDatabasePath(filePath) {
  const configuredPath = filePath || process.env.MAISON_IDENTITY_DB_PATH ||
    path.join(os.homedir(), ".local", "share", "la-maison-univers-ai", "identity.sqlite");
  if (typeof configuredPath !== "string" || configuredPath.trim() === "") {
    throw new IdentityStoreError("DATABASE_PATH_REQUIRED", "Un chemin de base d'identité valide est requis.");
  }

  const resolvedPath = path.resolve(configuredPath);
  if (isWithin(REPOSITORY_ROOT, resolvedPath)) {
    throw new IdentityStoreError(
      "DATABASE_PATH_IN_REPOSITORY",
      "La base d'identité doit être stockée hors du dépôt."
    );
  }
  return resolvedPath;
}

function normalizeEmail(email) {
  if (typeof email !== "string" || email.trim() === "") {
    throw new IdentityStoreError("INVALID_EMAIL", "Une adresse e-mail est requise.");
  }
  return email.trim().toLowerCase();
}

function requireText(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new IdentityStoreError("INVALID_INPUT", "Le champ \"" + field + "\" est requis.", { field });
  }
  return value;
}

const INITIAL_SCHEMA = `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY NOT NULL,
    email_normalized TEXT NOT NULL UNIQUE
      CHECK (length(email_normalized) BETWEEN 3 AND 320),
    email_original TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_algorithm TEXT NOT NULL,
    password_params TEXT NOT NULL DEFAULT '{}'
      CHECK (json_valid(password_params)),
    status TEXT NOT NULL DEFAULT 'pending_verification'
      CHECK (status IN ('pending_verification', 'active', 'disabled', 'locked')),
    failed_login_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
    locked_until TEXT,
    email_verified_at TEXT,
    password_changed_at TEXT,
    last_login_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (email_normalized = lower(trim(email_normalized)))
  ) STRICT;

  CREATE TABLE identity_profiles (
    account_id TEXT PRIMARY KEY NOT NULL,
    display_name TEXT,
    locale TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
  ) STRICT;

  CREATE TABLE roles (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE permissions (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE role_permissions (
    role_id TEXT NOT NULL,
    permission_id TEXT NOT NULL,
    PRIMARY KEY (role_id, permission_id),
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
    FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
  ) STRICT;

  CREATE TABLE account_roles (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    granted_by TEXT,
    granted_at TEXT NOT NULL,
    revoked_by TEXT,
    revoked_at TEXT,
    CHECK (revoked_at IS NULL OR revoked_at >= granted_at),
    CHECK (revoked_at IS NOT NULL OR revoked_by IS NULL),
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE RESTRICT,
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT,
    FOREIGN KEY (granted_by) REFERENCES accounts(id) ON DELETE SET NULL,
    FOREIGN KEY (revoked_by) REFERENCES accounts(id) ON DELETE SET NULL
  ) STRICT;

  CREATE UNIQUE INDEX account_roles_one_active_role
    ON account_roles(account_id, role_id) WHERE revoked_at IS NULL;
  CREATE INDEX account_roles_account_history
    ON account_roles(account_id, granted_at);
  CREATE INDEX account_roles_role_history
    ON account_roles(role_id, granted_at);

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    device_name TEXT,
    platform TEXT,
    ip_hash TEXT,
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT,
    revoked_reason TEXT,
    CHECK (expires_at > issued_at),
    CHECK (revoked_at IS NULL OR revoked_at >= issued_at),
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE RESTRICT
  ) STRICT;
  CREATE INDEX sessions_account_expiry ON sessions(account_id, expires_at);
  CREATE INDEX sessions_expiry ON sessions(expires_at);

  CREATE TABLE verification_tokens (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    purpose TEXT NOT NULL
      CHECK (purpose IN ('email_verification', 'password_reset', 'account_recovery')),
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL,
    CHECK (used_at IS NULL OR used_at >= created_at),
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE RESTRICT
  ) STRICT;
  CREATE INDEX verification_tokens_account_purpose
    ON verification_tokens(account_id, purpose);
  CREATE INDEX verification_tokens_expiry ON verification_tokens(expires_at);

  CREATE TABLE security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT,
    event_type TEXT NOT NULL,
    outcome TEXT NOT NULL,
    ip_hash TEXT,
    device_fingerprint_hash TEXT,
    details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json)),
    created_at TEXT NOT NULL,
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
  ) STRICT;
  CREATE INDEX security_events_account_created
    ON security_events(account_id, created_at);
  CREATE INDEX security_events_type_created
    ON security_events(event_type, created_at);

  CREATE TABLE identity_migrations (
    version INTEGER PRIMARY KEY NOT NULL CHECK (version > 0),
    name TEXT NOT NULL UNIQUE,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT;
`;

const MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    name: "identity_initial_schema",
    sql: INITIAL_SCHEMA
  })
]);

function migrationChecksum(migration) {
  return crypto.createHash("sha256").update(migration.sql).digest("hex");
}

function tableExists(db, name) {
  return Boolean(db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
  ).get(name));
}

class IdentityStore {
  constructor(options) {
    const settings = options || {};
    this.filePath = resolveDatabasePath(settings.filePath);
    this.closed = false;
    this.savepointSequence = 0;
    const existedBeforeOpen = fs.existsSync(this.filePath);

    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    if (!existedBeforeOpen) {
      let descriptor;
      try {
        descriptor = fs.openSync(this.filePath, "wx", 0o600);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      if (descriptor !== undefined) fs.closeSync(descriptor);
    } else {
      const fileStat = fs.lstatSync(this.filePath);
      if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
        throw new IdentityStoreError("INVALID_DATABASE_FILE", "Le chemin doit désigner un fichier SQLite régulier.");
      }
      if (process.platform !== "win32") fs.chmodSync(this.filePath, 0o600);
    }

    this.db = new DatabaseSync(this.filePath, {
      timeout: Number.isInteger(settings.busyTimeoutMs) && settings.busyTimeoutMs >= 0
        ? settings.busyTimeoutMs
        : 5000
    });

    try {
      this.db.exec("PRAGMA foreign_keys = ON");
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = FULL");
      this.db.exec("PRAGMA trusted_schema = OFF");
      this.db.exec("PRAGMA busy_timeout = " +
        (Number.isInteger(settings.busyTimeoutMs) && settings.busyTimeoutMs >= 0
          ? settings.busyTimeoutMs
          : 5000));
      this.initialize();
      if (process.platform !== "win32") fs.chmodSync(this.filePath, 0o600);
    } catch (error) {
      this.db.close();
      this.closed = true;
      throw error;
    }
  }

  initialize() {
    const applicationId = this.db.prepare("PRAGMA application_id").get().application_id;
    const currentVersion = this.db.prepare("PRAGMA user_version").get().user_version;
    const hasTables = this.db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1"
    ).get();

    if (applicationId !== 0 && applicationId !== APPLICATION_ID) {
      throw new IdentityStoreError("DATABASE_FILE_MISMATCH", "Le fichier SQLite appartient à une autre application.");
    }
    if (applicationId === 0 && hasTables) {
      throw new IdentityStoreError(
        "DATABASE_FILE_NOT_EMPTY",
        "Le fichier SQLite existant n'est pas vide et n'appartient pas au stockage d'identité."
      );
    }
    if (currentVersion > CURRENT_VERSION) {
      throw new IdentityStoreError("DATABASE_VERSION_NEWER", "La base d'identité utilise une version plus récente.");
    }

    for (const migration of MIGRATIONS) {
      if (migration.version <= currentVersion) continue;
      this.applyMigration(migration);
    }
    this.verifyMigrationHistory();
  }

  applyMigration(migration) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(migration.sql);
      const now = new Date().toISOString();
      const insertRole = this.db.prepare(
        "INSERT INTO roles (id, name, description, created_at) VALUES (?, ?, ?, ?)"
      );
      for (const role of ["member", "admin", "owner"]) {
        insertRole.run(role, role, null, now);
      }
      this.db.prepare(
        "INSERT INTO identity_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)"
      ).run(migration.version, migration.name, migrationChecksum(migration), now);
      this.db.exec("PRAGMA application_id = " + APPLICATION_ID);
      this.db.exec("PRAGMA user_version = " + migration.version);
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  verifyMigrationHistory() {
    if (!tableExists(this.db, "identity_migrations")) {
      throw new IdentityStoreError("MIGRATION_HISTORY_MISSING", "L'historique des migrations est absent.");
    }
    const rows = this.db.prepare(
      "SELECT version, name, checksum FROM identity_migrations ORDER BY version"
    ).all();
    if (rows.length !== this.db.prepare("PRAGMA user_version").get().user_version) {
      throw new IdentityStoreError("MIGRATION_HISTORY_INVALID", "L'historique des migrations est incomplet.");
    }
    for (let index = 0; index < rows.length; index += 1) {
      const migration = MIGRATIONS[index];
      const row = rows[index];
      if (!migration || row.version !== migration.version || row.name !== migration.name ||
          row.checksum !== migrationChecksum(migration)) {
        throw new IdentityStoreError(
          "MIGRATION_HISTORY_INVALID",
          "L'historique des migrations ne correspond pas au schéma attendu.",
          { version: row.version }
        );
      }
    }
  }

  assertOpen() {
    if (this.closed) {
      throw new IdentityStoreError("DATABASE_CLOSED", "La base d'identité est fermée.");
    }
  }

  atomic(callback) {
    this.assertOpen();
    const savepoint = "identity_store_" + (++this.savepointSequence);
    this.db.exec("SAVEPOINT " + savepoint);
    try {
      const result = callback();
      if (result && typeof result.then === "function") {
        throw new IdentityStoreError(
          "ASYNC_TRANSACTION_NOT_SUPPORTED",
          "Les transactions d'identité doivent être synchrones."
        );
      }
      this.db.exec("RELEASE SAVEPOINT " + savepoint);
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK TO SAVEPOINT " + savepoint);
      this.db.exec("RELEASE SAVEPOINT " + savepoint);
      throw error;
    }
  }

  transaction(callback) {
    this.assertOpen();
    if (typeof callback !== "function" || this.db.isTransaction) {
      throw new IdentityStoreError("INVALID_TRANSACTION", "Une transaction synchrone indépendante est requise.");
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback(this);
      if (result && typeof result.then === "function") {
        throw new IdentityStoreError(
          "ASYNC_TRANSACTION_NOT_SUPPORTED",
          "Les transactions d'identité doivent être synchrones."
        );
      }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  createAccount(input) {
    this.assertOpen();
    const account = input || {};
    const emailOriginal = requireText(account.email, "email");
    const emailNormalized = normalizeEmail(emailOriginal);
    const passwordHash = requireText(account.passwordHash, "passwordHash");
    const passwordAlgorithm = requireText(account.passwordAlgorithm, "passwordAlgorithm");
    const status = account.status || "pending_verification";
    const now = account.now || new Date().toISOString();
    const id = account.id || crypto.randomUUID();
    const allowedStatuses = new Set(["pending_verification", "active", "disabled", "locked"]);
    if (!allowedStatuses.has(status)) {
      throw new IdentityStoreError("INVALID_STATUS", "État de compte invalide.");
    }
    const passwordParams = JSON.stringify(account.passwordParams || {});
    const normalizedEmail = normalizeEmail(emailNormalized);

    return this.atomic(() => {
      this.db.prepare(`
        INSERT INTO accounts (
          id, email_normalized, email_original, password_hash, password_algorithm,
          password_params, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        normalizedEmail,
        emailOriginal,
        passwordHash,
        passwordAlgorithm,
        passwordParams,
        status,
        now,
        now
      );
      return {
        id,
        email: emailOriginal,
        status,
        createdAt: now
      };
    });
  }

  assignRole(input) {
    this.assertOpen();
    const assignment = input || {};
    const accountId = requireText(assignment.accountId, "accountId");
    const roleName = requireText(assignment.role, "role");
    const now = assignment.now || new Date().toISOString();
    const id = assignment.id || crypto.randomUUID();
    const grantedBy = assignment.grantedBy || null;

    return this.atomic(() => {
      const role = this.db.prepare("SELECT id FROM roles WHERE name = ?").get(roleName);
      if (!role) {
        throw new IdentityStoreError("ROLE_NOT_FOUND", "Le rôle demandé n'existe pas.", { role: roleName });
      }
      this.db.prepare(`
        INSERT INTO account_roles (id, account_id, role_id, granted_by, granted_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, accountId, role.id, grantedBy, now);
      return { id, accountId, role: roleName, grantedBy, grantedAt: now, revokedAt: null };
    });
  }

  revokeRole(input) {
    this.assertOpen();
    const assignment = input || {};
    const accountId = requireText(assignment.accountId, "accountId");
    const roleName = requireText(assignment.role, "role");
    const revokedBy = assignment.revokedBy || null;
    const now = assignment.now || new Date().toISOString();

    return this.atomic(() => {
      const role = this.db.prepare("SELECT id FROM roles WHERE name = ?").get(roleName);
      if (!role) {
        throw new IdentityStoreError("ROLE_NOT_FOUND", "Le rôle demandé n'existe pas.", { role: roleName });
      }
      const result = this.db.prepare(`
        UPDATE account_roles
        SET revoked_at = ?, revoked_by = ?
        WHERE id = (
          SELECT id FROM account_roles
          WHERE account_id = ? AND role_id = ? AND revoked_at IS NULL
          ORDER BY granted_at DESC LIMIT 1
        )
      `).run(now, revokedBy, accountId, role.id);
      if (result.changes !== 1) {
        throw new IdentityStoreError(
          "ROLE_ASSIGNMENT_NOT_FOUND",
          "Aucune attribution active de ce rôle n'a été trouvée."
        );
      }
      return { accountId, role: roleName, revokedBy, revokedAt: now };
    });
  }

  listRoleAssignments(accountId) {
    this.assertOpen();
    const checkedAccountId = requireText(accountId, "accountId");
    return this.db.prepare(`
      SELECT ar.id, ar.account_id AS accountId, r.name AS role,
        ar.granted_by AS grantedBy, ar.granted_at AS grantedAt,
        ar.revoked_by AS revokedBy, ar.revoked_at AS revokedAt
      FROM account_roles ar
      JOIN roles r ON r.id = ar.role_id
      WHERE ar.account_id = ?
      ORDER BY ar.granted_at, ar.id
    `).all(checkedAccountId);
  }

  getSchemaInfo() {
    this.assertOpen();
    return {
      applicationId: this.db.prepare("PRAGMA application_id").get().application_id,
      version: this.db.prepare("PRAGMA user_version").get().user_version,
      migrations: this.db.prepare(
        "SELECT version, name, checksum, applied_at AS appliedAt FROM identity_migrations ORDER BY version"
      ).all()
    };
  }

  close() {
    if (this.closed) return;
    if (this.db.isTransaction) {
      throw new IdentityStoreError("TRANSACTION_ACTIVE", "Impossible de fermer la base pendant une transaction.");
    }
    this.db.exec("PRAGMA wal_checkpoint(FULL)");
    this.db.close();
    this.closed = true;
  }
}

module.exports = Object.freeze({
  version: "0.1.0",
  IdentityStore,
  IdentityStoreError,
  CURRENT_VERSION
});