const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Dev Live Reload", () => {
  describe("package activation", () => {
    let [pack, mainModule] = [];

    beforeEach((t) => {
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
      t.mock.method(lumine.window, "isDevMode", () => true);
      t.mock.method(lumine.window, "isSpecMode", () => false);
    });

    it("stops watching all files", async (t) => {
      t.mock.method(lumine.packages, "hasActivatedInitialPackages", () => true);
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      assert.notEqual(mainModule.uiWatcher, null);

      t.mock.method(mainModule.uiWatcher, "destroy");

      await lumine.packages.deactivatePackage("dev-live-reload");
      assert.ok(mainModule.uiWatcher.destroy.mock.callCount() > 0);
    });

    it("unsubscribes from the onDidActivateInitialPackages subscription if it is disabled before all initial packages are activated", async (t) => {
      const { mainModule } = await lumine.packages.activatePackage("dev-live-reload");
      assert.equal(mainModule.activatedDisposable.disposed, false);

      await lumine.packages.deactivatePackage("dev-live-reload");
      assert.equal(mainModule.activatedDisposable.disposed, true);

      t.mock.method(mainModule, "startWatching", () => {});
      lumine.packages.emitter.emit("did-activate-initial-packages");
      assert.equal(mainModule.startWatching.mock.callCount(), 0);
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
