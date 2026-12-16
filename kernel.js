(function attachKernel(root, factory) {
  "use strict";

  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.MaisonUniversAI = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function createCoreApi() {
  "use strict";

  class CoreError extends Error {
    constructor(code, message, options) {
      super(message);
      this.name = "MaisonUniversAIError";
      this.code = code;
      this.moduleId = options && options.moduleId ? options.moduleId : null;

      if (options && options.cause !== undefined) {
        this.cause = options.cause;
      }

      if (options && options.details !== undefined) {
        this.details = options.details;
      }
    }
  }

  function createEventBus() {
    const listeners = new Map();

    return Object.freeze({
      on(eventName, listener) {
        if (typeof eventName !== "string" || eventName.trim() === "") {
          throw new CoreError("INVALID_EVENT", "Le nom de l'événement est requis.");
        }

        if (typeof listener !== "function") {
          throw new CoreError("INVALID_LISTENER", "Le gestionnaire doit être une fonction.");
        }

        if (!listeners.has(eventName)) {
          listeners.set(eventName, new Set());
        }

        const eventListeners = listeners.get(eventName);
        eventListeners.add(listener);

        return function unsubscribe() {
          eventListeners.delete(listener);

          if (eventListeners.size === 0) {
            listeners.delete(eventName);
          }
        };
      },

      emit(eventName, payload) {
        if (typeof eventName !== "string" || eventName.trim() === "") {
          throw new CoreError("INVALID_EVENT", "Le nom de l'événement est requis.");
        }

        const eventListeners = listeners.get(eventName);

        if (!eventListeners) {
          return;
        }

        Array.from(eventListeners).forEach(listener => listener(payload));
      }
    });
  }

  function createKernel(options) {
    const settings = options || {};

    if (!settings.config || typeof settings.config !== "object" || Array.isArray(settings.config)) {
      if (settings.config !== undefined) {
        throw new CoreError("INVALID_CONFIG", "La configuration doit être un objet.");
      }
    }

    const config = Object.freeze(Object.assign({}, settings.config || {}));
    const events = createEventBus();
    const modules = new Map();
    const moduleStates = new Map();
    const services = new Map();
    let state = "created";
    let startedModules = [];

    function getStatus() {
      const currentModules = {};
      moduleStates.forEach((moduleState, id) => {
        currentModules[id] = moduleState;
      });

      return {
        state,
        modules: currentModules
      };
    }

    function resolveStartOrder() {
      const order = [];
      const marks = new Map();

      function visit(id, chain) {
        const mark = marks.get(id);

        if (mark === "done") {
          return;
        }

        if (mark === "visiting") {
          throw new CoreError(
            "DEPENDENCY_CYCLE",
            "Dépendance circulaire entre les modules : " + chain.concat(id).join(" -> "),
            { moduleId: id }
          );
        }

        const moduleDefinition = modules.get(id);

        if (!moduleDefinition) {
          throw new CoreError(
            "MISSING_DEPENDENCY",
            "Le module requis \"" + id + "\" n'est pas enregistré.",
            { moduleId: chain.length ? chain[chain.length - 1] : id }
          );
        }

        marks.set(id, "visiting");
        moduleDefinition.requires.forEach(dependencyId => visit(dependencyId, chain.concat(id)));
        marks.set(id, "done");
        order.push(moduleDefinition);
      }

      modules.forEach((_moduleDefinition, id) => visit(id, []));
      return order;
    }

    function createModuleContext() {
      return Object.freeze({
        config,
        events,
        getStatus,
        registerService(id, service) {
          if (typeof id !== "string" || id.trim() === "") {
            throw new CoreError("INVALID_SERVICE", "L'identifiant du service est requis.");
          }

          if (!service || typeof service !== "object") {
            throw new CoreError("INVALID_SERVICE", "Le service \"" + id + "\" doit être un objet.");
          }

          if (services.has(id)) {
            throw new CoreError("DUPLICATE_SERVICE", "Le service \"" + id + "\" est déjà enregistré.", {
              moduleId: id
            });
          }

          services.set(id, service);
          return service;
        },
        unregisterService(id) {
          return services.delete(id);
        },
        getService(id) {
          return services.get(id) || null;
        }
      });
    }

    return Object.freeze({
      register(moduleDefinition) {
        if (state !== "created") {
          throw new CoreError("INVALID_STATE", "Les modules ne peuvent être enregistrés qu'avant le démarrage.");
        }

        if (!moduleDefinition || typeof moduleDefinition !== "object") {
          throw new CoreError("INVALID_MODULE", "La définition du module doit être un objet.");
        }

        const id = moduleDefinition.id;

        if (typeof id !== "string" || id.trim() === "") {
          throw new CoreError("INVALID_MODULE", "Chaque module doit avoir un identifiant non vide.");
        }

        if (modules.has(id)) {
          throw new CoreError("DUPLICATE_MODULE", "Le module \"" + id + "\" est déjà enregistré.", {
            moduleId: id
          });
        }

        if (typeof moduleDefinition.start !== "function") {
          throw new CoreError("INVALID_MODULE", "Le module \"" + id + "\" doit définir start().", {
            moduleId: id
          });
        }

        const requires = moduleDefinition.requires || [];

        if (!Array.isArray(requires) || requires.some(dependencyId => typeof dependencyId !== "string")) {
          throw new CoreError("INVALID_MODULE", "Les dépendances du module doivent être une liste d'identifiants.", {
            moduleId: id
          });
        }

        modules.set(id, {
          id,
          requires: requires.slice(),
          start: moduleDefinition.start,
          stop: typeof moduleDefinition.stop === "function" ? moduleDefinition.stop : null
        });
        moduleStates.set(id, "registered");
        return getStatus();
      },

      async start() {
        if (state === "running") {
          return getStatus();
        }

        if (state !== "created") {
          throw new CoreError("INVALID_STATE", "Le noyau ne peut pas démarrer depuis l'état \"" + state + "\".");
        }

        state = "starting";
        const startOrder = [];
        startedModules = [];

        try {
          startOrder.push.apply(startOrder, resolveStartOrder());
          const context = createModuleContext();

          for (const moduleDefinition of startOrder) {
            moduleStates.set(moduleDefinition.id, "starting");
            await moduleDefinition.start(context);
            moduleStates.set(moduleDefinition.id, "running");
            startedModules.push(moduleDefinition);
          }

          state = "running";
          return getStatus();
        } catch (error) {
          const failedModule = startOrder.find(moduleDefinition =>
            moduleStates.get(moduleDefinition.id) === "starting"
          );
          const rollbackErrors = [];
          const context = createModuleContext();

          for (let index = startedModules.length - 1; index >= 0; index -= 1) {
            const moduleDefinition = startedModules[index];

            try {
              if (moduleDefinition.stop) {
                await moduleDefinition.stop(context);
              }
              moduleStates.set(moduleDefinition.id, "stopped");
            } catch (rollbackError) {
              moduleStates.set(moduleDefinition.id, "failed");
              rollbackErrors.push({ moduleId: moduleDefinition.id, error: rollbackError });
            }
          }

          if (failedModule) {
            moduleStates.set(failedModule.id, "failed");
          }

          state = "failed";
          startedModules = [];
          throw new CoreError("CORE_START_FAILED", "Le démarrage du noyau a échoué.", {
            moduleId: failedModule ? failedModule.id : null,
            cause: error,
            details: { rollbackErrors }
          });
        }
      },

      async stop() {
        if (state === "stopped") {
          return getStatus();
        }

        if (state === "created") {
          state = "stopped";
          return getStatus();
        }

        if (state !== "running") {
          throw new CoreError("INVALID_STATE", "Le noyau ne peut pas s'arrêter depuis l'état \"" + state + "\".");
        }

        state = "stopping";
        const stopErrors = [];
        const context = createModuleContext();

        for (let index = startedModules.length - 1; index >= 0; index -= 1) {
          const moduleDefinition = startedModules[index];

          try {
            if (moduleDefinition.stop) {
              await moduleDefinition.stop(context);
            }
            moduleStates.set(moduleDefinition.id, "stopped");
          } catch (error) {
            moduleStates.set(moduleDefinition.id, "failed");
            stopErrors.push({ moduleId: moduleDefinition.id, error });
          }
        }

        startedModules = [];
        state = stopErrors.length ? "failed" : "stopped";

        if (stopErrors.length) {
          throw new CoreError("CORE_STOP_FAILED", "Un ou plusieurs modules n'ont pas pu s'arrêter.", {
            details: { stopErrors }
          });
        }

        return getStatus();
      },

      getStatus
    });
  }

  return Object.freeze({
    version: "0.1.0",
    CoreError,
    createEventBus,
    createKernel
  });
});
