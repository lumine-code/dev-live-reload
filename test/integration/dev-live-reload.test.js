const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");

function useLegacyStartup(t) {
  if (lumine.window.getStartupPhase) t.mock.method(lumine.window, "getStartupPhase", () => null);
}

describe("Dev Live Reload", () => {
  describe("window startup phases", () => {
    beforeEach((t) => {
      t.mock.method(lumine.window, "isDevMode", () => true);
      t.mock.method(lumine.window, "isSpecMode", () => false);
      // These tests also run against the last published editor.
      if (!lumine.window.getStartupPhase) {
        lumine.window.getStartupPhase = () => "restoring";
        t.after(() => delete lumine.window.getStartupPhase);
      }
    });

    it("starts automatically at window idle, after the initial package event", async (t) => {
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      const start = t.mock.method(mainModule, "startWatching", () => {});
      lumine.packages.emitter.emit("did-activate-initial-packages");
      assert.equal(start.mock.callCount(), 0);
      await lumine.hooks.trigger("core:window-idle");
      assert.equal(start.mock.callCount(), 1);
    });

    it("starts when enabled in an already idle window", async () => {
      await lumine.hooks.trigger("core:window-idle");
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      assert.ok(mainModule.uiWatcher);
    });

    it("can reload immediately and skips the later automatic start", async (t) => {
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      const reloadAll = t.mock.fn();
      const start = t.mock.method(mainModule, "startWatching", () => ({
        reloadAll,
        destroy() {},
      }));
      const target = lumine.views.getView(lumine.workspace);
      assert.ok(await lumine.commands.dispatch(target, "dev-live-reload:reload-all"));
      assert.equal(reloadAll.mock.callCount(), 1);
      await lumine.hooks.trigger("core:window-idle");
      assert.equal(start.mock.callCount(), 1);
    });

    it("cancels a pending idle start on deactivation", async (t) => {
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      const start = t.mock.method(mainModule, "startWatching", () => {});
      lumine.packages.emitter.emit("did-activate-initial-packages");
      await lumine.packages.deactivatePackage("dev-live-reload");
      await lumine.hooks.trigger("core:window-idle");
      assert.equal(start.mock.callCount(), 0);
    });
  });

  describe("package activation", () => {
    let [pack, mainModule] = [];

    beforeEach((t) => {
      useLegacyStartup(t);
      pack = lumine.packages.loadPackage("dev-live-reload");
      pack.requireMainModule();
      mainModule = pack.mainModule;
      t.mock.method(mainModule, "startWatching", () => {});
    });

    describe("when the window is not in dev mode", () => {
      beforeEach((t) => t.mock.method(lumine.window, "isDevMode", () => false));

      it("does not watch files", async (t) => {
        t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);

        await lumine.packages.activatePackage("dev-live-reload");
        assert.equal(mainModule.startWatching.mock.callCount(), 0);
      });
    });

    describe("when the window is in spec mode", () => {
      beforeEach((t) => t.mock.method(lumine.window, "isSpecMode", () => true));

      it("does not watch files", async (t) => {
        t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);

        await lumine.packages.activatePackage("dev-live-reload");
        assert.equal(mainModule.startWatching.mock.callCount(), 0);
      });
    });

    describe("when the window is in dev mode", () => {
      beforeEach((t) => {
        t.mock.method(lumine.window, "isDevMode", () => true);
        t.mock.method(lumine.window, "isSpecMode", () => false);
      });

      it("watches files", async (t) => {
        t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);

        await lumine.packages.activatePackage("dev-live-reload");
        assert.ok(mainModule.startWatching.mock.callCount() > 0);
      });
    });

    describe("when the window is in both dev mode and spec mode", () => {
      beforeEach((t) => {
        t.mock.method(lumine.window, "isDevMode", () => true);
        t.mock.method(lumine.window, "isSpecMode", () => true);
      });

      it("does not watch files", async (t) => {
        t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);

        await lumine.packages.activatePackage("dev-live-reload");
        assert.equal(mainModule.startWatching.mock.callCount(), 0);
      });
    });

    describe("when the package is activated before initial packages have been activated", () => {
      beforeEach((t) => {
        t.mock.method(lumine.window, "isDevMode", () => true);
        t.mock.method(lumine.window, "isSpecMode", () => false);
      });

      it("waits until all initial packages have been activated before watching files", async () => {
        await lumine.packages.activatePackage("dev-live-reload");
        assert.equal(mainModule.startWatching.mock.callCount(), 0);

        lumine.packages.emitter.emit("did-activate-initial-packages");
        assert.ok(mainModule.startWatching.mock.callCount() > 0);
      });
    });
  });

  describe("package deactivation", () => {
    beforeEach((t) => {
      useLegacyStartup(t);
      t.mock.method(lumine.window, "isDevMode", () => true);
      t.mock.method(lumine.window, "isSpecMode", () => false);
    });

    it("stops watching all files", async (t) => {
      t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      assert.notEqual(mainModule.uiWatcher, null);

      const destroy = t.mock.method(mainModule.uiWatcher, "destroy");

      await lumine.packages.deactivatePackage("dev-live-reload");
      assert.equal(destroy.mock.callCount(), 1);
    });

    it("unsubscribes from the onDidActivateInitialPackages subscription if it is disabled before all initial packages are activated", async (t) => {
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      const subscription = mainModule.activatedDisposable;
      const start = t.mock.method(mainModule, "startWatching", () => {});
      assert.equal(subscription.disposed, false);

      await lumine.packages.deactivatePackage("dev-live-reload");
      assert.equal(subscription.disposed, true);

      lumine.packages.emitter.emit("did-activate-initial-packages");
      assert.equal(start.mock.callCount(), 0);
    });

    it("removes its commands", async (t) => {
      t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);
      await lumine.packages.activatePackage("dev-live-reload");
      assert.ok(
        lumine.commands
          .findCommands({ target: lumine.views.getView(lumine.workspace) })
          .filter((command) => command.name.startsWith("dev-live-reload")).length > 0,
      );

      await lumine.packages.deactivatePackage("dev-live-reload");
      assert.equal(
        lumine.commands
          .findCommands({ target: lumine.views.getView(lumine.workspace) })
          .filter((command) => command.name.startsWith("dev-live-reload")).length,
        0,
      );
    });
  });
});
