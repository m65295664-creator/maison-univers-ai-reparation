"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { CoreError, createEventBus, createKernel } = require("../core/kernel.js");

test("démarre les modules après leurs dépendances et permet leur communication", async () => {
  const kernel = createKernel({ config: { environment: "test" } });
  const startOrder = [];
  let receivedPayload;
  let eventBus;

  kernel.register({
    id: "assistant",
    requires: ["knowledge"],
    start({ config, events }) {
      assert.equal(config.environment, "test");
      events.on("knowledge:ready", payload => {
        receivedPayload = payload;
      });
      startOrder.push("assistant");
    }
  });
  kernel.register({
    id: "knowledge",
    start({ events }) {
      eventBus = events;
      startOrder.push("knowledge");
    }
  });

  const status = await kernel.start();
  eventBus.emit("knowledge:ready", { count: 3 });

  assert.deepEqual(startOrder, ["knowledge", "assistant"]);
  assert.deepEqual(receivedPayload, { count: 3 });
  assert.equal(status.state, "running");
  assert.equal(status.modules.assistant, "running");
});

test("refuse les identifiants de module en double et les dépendances manquantes", async () => {
  const duplicateKernel = createKernel();
  duplicateKernel.register({ id: "core", start() {} });

  assert.throws(
    () => duplicateKernel.register({ id: "core", start() {} }),
    error => error instanceof CoreError && error.code === "DUPLICATE_MODULE"
  );

  const missingDependencyKernel = createKernel();
  missingDependencyKernel.register({ id: "search", requires: ["knowledge"], start() {} });

  await assert.rejects(
    missingDependencyKernel.start(),
    error => error.code === "CORE_START_FAILED" && error.cause.code === "MISSING_DEPENDENCY"
  );
});

test("détecte les dépendances circulaires sans démarrer de module", async () => {
  const kernel = createKernel();
  let started = false;
  kernel.register({ id: "a", requires: ["b"], start() { started = true; } });
  kernel.register({ id: "b", requires: ["a"], start() { started = true; } });

  await assert.rejects(
    kernel.start(),
    error => error.cause.code === "DEPENDENCY_CYCLE"
  );
  assert.equal(started, false);
  assert.equal(kernel.getStatus().state, "failed");
});

test("annule les modules déjà démarrés si un démarrage échoue", async () => {
  const kernel = createKernel();
  const lifecycle = [];
  kernel.register({
    id: "first",
    start() { lifecycle.push("start:first"); },
    stop() { lifecycle.push("stop:first"); }
  });
  kernel.register({
    id: "second",
    requires: ["first"],
    start() {
      lifecycle.push("start:second");
      throw new Error("Échec simulé");
    }
  });

  await assert.rejects(
    kernel.start(),
    error => error.code === "CORE_START_FAILED" && error.moduleId === "second"
  );
  assert.deepEqual(lifecycle, ["start:first", "start:second", "stop:first"]);
  assert.equal(kernel.getStatus().modules.first, "stopped");
});

test("arrête les modules dans l'ordre inverse et remonte les erreurs d'arrêt", async () => {
  const kernel = createKernel();
  const lifecycle = [];
  kernel.register({
    id: "first",
    start() { lifecycle.push("start:first"); },
    stop() { lifecycle.push("stop:first"); }
  });
  kernel.register({
    id: "second",
    requires: ["first"],
    start() { lifecycle.push("start:second"); },
    stop() {
      lifecycle.push("stop:second");
      throw new Error("Arrêt simulé");
    }
  });

  await kernel.start();
  await assert.rejects(
    kernel.stop(),
    error => error.code === "CORE_STOP_FAILED" && error.details.stopErrors.length === 1
  );
  assert.deepEqual(lifecycle, ["start:first", "start:second", "stop:second", "stop:first"]);
  assert.equal(kernel.getStatus().state, "failed");
});

test("désabonne un gestionnaire du bus d'événements", () => {
  const events = createEventBus();
  const received = [];
  const unsubscribe = events.on("test:event", value => received.push(value));

  events.emit("test:event", 1);
  unsubscribe();
  events.emit("test:event", 2);

  assert.deepEqual(received, [1]);
  assert.throws(
    () => events.emit("", null),
    error => error.code === "INVALID_EVENT"
  );
});

test("rend la configuration et les erreurs d'entrée explicites", async () => {
  const kernel = createKernel({ config: { mode: "safe" } });
  kernel.register({ id: "valid", start() {} });

  assert.throws(
    () => createKernel({ config: "invalid" }),
    error => error.code === "INVALID_CONFIG"
  );

  await kernel.start();
  assert.throws(
    () => kernel.register({ id: "late", start() {} }),
    error => error.code === "INVALID_STATE"
  );
});